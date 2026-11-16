"""Gemini-powered features: exercise generation and free-text correction.

Uses Google's current official SDK `google-genai` (the older `google-generativeai`
package is deprecated, and Gemini 1.5 models are no longer served).

Configuration (backend/.env):
    GEMINI_API_KEY          required - create one at https://aistudio.google.com/apikey
    GEMINI_MODEL            optional - defaults to gemini-3.8-flash
    GEMINI_FALLBACK_MODELS  optional - comma-separated models tried when the main one is
                            overloaded or too slow; defaults to gemini-3.5-flash,gemini-3.6-flash
"""

import json
import logging
import os
import re
import time
from pathlib import Path
from typing import Literal

import httpx2  # the HTTP library google-genai uses (for timeout / network exceptions)
from dotenv import load_dotenv
from google import genai
from google.genai import errors, types
from pydantic import BaseModel, Field, ValidationError
from pypdf import PdfReader
from pypdf.errors import PdfReadError

load_dotenv(Path(__file__).resolve().parent / ".env")

GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.8-flash")
FALLBACK_MODELS = [m.strip() for m in os.getenv("GEMINI_FALLBACK_MODELS", "gemini-3.5-flash,gemini-3.6-flash").split(",") if m.strip()]
# Models to try, in order, without duplicates.
MODEL_CHAIN = list(dict.fromkeys([GEMINI_MODEL, *FALLBACK_MODELS]))
REQUEST_TIMEOUT_MS = 60_000  # per model; a busy model can otherwise hang for minutes

log = logging.getLogger("uvicorn.error")
MAX_LESSON_CHARS = 200_000  # plenty for a lesson; keeps requests (and costs) bounded
MAX_FREE_TEXT_CHARS = 5_000


class AIServiceError(Exception):
    """A problem we can explain to the user. status_code becomes the HTTP status."""

    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.message = message


# ---------------------------------------------------------------------------
# Response shapes (also sent to Gemini as JSON schemas)
# ---------------------------------------------------------------------------


class AIExercise(BaseModel):
    """Same fields as the `Exercise` table (minus id / lesson_id, which the endpoint sets)."""

    exercise_type: Literal["gap-fill", "true-false"]
    question_text: str
    correct_answer: str


class AIExerciseList(BaseModel):
    exercises: list[AIExercise]


class FreeTextCorrection(BaseModel):
    corrected_text: str
    score: int = Field(ge=0, le=10)
    feedback_pt_br: str


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _client() -> genai.Client:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise AIServiceError(503, "No Gemini API key configured. Add GEMINI_API_KEY to backend/.env and restart the backend.")
    return genai.Client(api_key=api_key)


class _Overloaded(Exception):
    """The model is busy (5xx / 429), unavailable (404) or too slow - worth trying the next model."""


def _call_model(client: genai.Client, model: str, prompt: str, schema: type[BaseModel], system: str | None):
    try:
        return client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                system_instruction=system,
                response_mime_type="application/json",
                response_json_schema=schema.model_json_schema(),
                # Our own timeout and no hidden SDK retries: on overload we move on to the next model.
                http_options=types.HttpOptions(
                    timeout=REQUEST_TIMEOUT_MS, retry_options=types.HttpRetryOptions(attempts=1)
                ),
            ),
        )
    except errors.ClientError as e:  # 4xx: bad key, quota, invalid request
        if e.code in (401, 403) or "API key" in (e.message or ""):
            raise AIServiceError(503, "The Gemini API key was rejected. Check GEMINI_API_KEY in backend/.env.")
        if e.code == 429:
            raise _Overloaded(f"{model}: rate limit / quota (429)")
        if e.code == 404:
            raise _Overloaded(f"{model}: not available (404)")
        raise AIServiceError(422, f"Gemini rejected the request: {e.message}")
    except errors.ServerError as e:  # 5xx, typically 503 "high demand"
        raise _Overloaded(f"{model}: server error {e.code}")
    except httpx2.TimeoutException:
        raise _Overloaded(f"{model}: no answer within {REQUEST_TIMEOUT_MS // 1000}s")
    except errors.APIError as e:
        raise AIServiceError(502, f"Gemini API error: {e.message}")
    except (httpx2.TransportError, OSError):  # DNS, connection refused, no internet
        raise AIServiceError(502, "Could not reach the Gemini API. Check your internet connection.")


def _generate_json(prompt: str, schema: type[BaseModel], system: str | None = None) -> BaseModel:
    """Call Gemini with a JSON schema and return the validated Pydantic object.

    Tries the models in MODEL_CHAIN in order; a busy, missing or slow model is skipped.
    """
    client = _client()
    problems = []
    started = time.monotonic()
    response = None
    for attempt in (1, 2):
        for model in MODEL_CHAIN:
            try:
                response = _call_model(client, model, prompt, schema, system)
                break
            except _Overloaded as e:
                problems.append(str(e))
                log.warning("Gemini fallback (round %d): %s", attempt, e)
        # Overload refusals usually come back within seconds and often clear up quickly,
        # so one more round after a short pause is worth it - but not after slow timeouts.
        if response is not None or time.monotonic() - started > 30:
            break
        time.sleep(3)
    if response is None:
        raise AIServiceError(
            503,
            "Gemini is overloaded right now (all models busy). Please try again in a few minutes. "
            f"Details: {'; '.join(problems)}",
        )

    text = response.text  # None when the answer was blocked or empty
    if not text:
        raise AIServiceError(502, "Gemini returned no answer (it may have been blocked by a safety filter).")
    try:
        return schema.model_validate(json.loads(text))
    except (json.JSONDecodeError, ValidationError):
        raise AIServiceError(502, "Gemini's answer was not in the expected format. Please try again.")


def extract_pdf_text(path: Path) -> str:
    """Return the plain text of a lesson PDF."""
    try:
        reader = PdfReader(path)
        text = "\n".join(page.extract_text() or "" for page in reader.pages).strip()
    except (OSError, PdfReadError, ValueError, KeyError):
        raise AIServiceError(422, "Could not read this lesson's PDF.")
    if len(text) < 30:
        raise AIServiceError(422, "This lesson's PDF contains no readable text (it may be scanned).")
    return text[:MAX_LESSON_CHARS]


# ---------------------------------------------------------------------------
# Phase 2: exercise generation
# ---------------------------------------------------------------------------

GENERATION_SYSTEM = """You are a German teacher creating exercises for a study app. \
The app grades answers by exact comparison (ignoring only upper/lower case and extra spaces), \
so every exercise must have exactly one correct answer.

- "gap-fill" (Lückentext): one German sentence with exactly one gap written as ___ \
(three underscores), followed by a hint in parentheses, e.g. "Ich fahre mit ___ Bus. (der)". \
correct_answer is only the missing word(s), e.g. "dem". The hint must never be identical \
to the answer - it gives the base form the learner has to change.
- "true-false" (Wahr/Falsch): one German statement about the text or about a grammar rule \
from it. correct_answer is exactly "wahr" or "falsch".

Use correct, natural standard German. Create new sentences instead of copying the text's."""


def generate_exercises_from_text(text: str, level: str, count: int) -> list[AIExercise]:
    """Ask Gemini for `count` gap-fill and `count` true/false exercises based on `text`."""
    prompt = (
        f"You are a German teacher. Read the following text and generate {count} 'gap-fill' "
        f"(lueckentext) exercises and {count} 'true/false' (wahr_falsch) exercises appropriate "
        f"for CEFR level {level}. Focus on grammar topics like V2-Regel and Wechselpräpositionen."
        f"\n\nText:\n\"\"\"\n{text}\n\"\"\""
    )
    result = _generate_json(prompt, AIExerciseList, system=GENERATION_SYSTEM)

    exercises = []
    for ex in result.exercises:
        question, answer = ex.question_text.strip(), ex.correct_answer.strip()
        if not question or not answer:
            continue
        if ex.exercise_type == "gap-fill":
            if "___" not in question:
                continue
            hint = re.search(r"\(([^()]*)\)\s*$", question)
            if hint and hint.group(1).strip().casefold() == answer.casefold():
                continue  # the hint gives the answer away, e.g. "Heute koche ___ ... (ich)" -> "ich"
        if ex.exercise_type == "true-false":
            answer = answer.lower()
            if answer not in ("wahr", "falsch"):
                continue
        exercises.append(AIExercise(exercise_type=ex.exercise_type, question_text=question, correct_answer=answer))
    if not exercises:
        raise AIServiceError(502, "Gemini didn't produce any usable exercises. Please try again.")
    return exercises


# ---------------------------------------------------------------------------
# Phase 3: free-text correction
# ---------------------------------------------------------------------------


def correct_german_text(user_text: str) -> FreeTextCorrection:
    """Have Gemini correct a learner's German text and explain the errors in Brazilian Portuguese."""
    user_text = user_text.strip()
    if not user_text:
        raise AIServiceError(422, "Please write some German text first.")
    if len(user_text) > MAX_FREE_TEXT_CHARS:
        raise AIServiceError(422, f"The text is too long (max. {MAX_FREE_TEXT_CHARS} characters).")

    prompt = (
        "You are a strict but encouraging German tutor. A student submitted this text: "
        f"'{user_text}'. Evaluate it for A2/B1 level. Check for V2-Regel, Adjektivdeklination, "
        "and Dativ/Akkusativ errors. Return a JSON with three keys: 'corrected_text' (the flawless "
        "German version), 'score' (0 to 10), and 'feedback_pt_br' (clear explanations in Brazilian Portuguese)."
    )
    return _generate_json(prompt, FreeTextCorrection)


# ---------------------------------------------------------------------------
# Curriculum: automatic generation of the next lesson
# ---------------------------------------------------------------------------


class VocabularyItem(BaseModel):
    word: str = Field(description="German word or phrase; nouns with article, e.g. 'die Kaserne'")
    translation: str = Field(description="Brazilian Portuguese translation")
    example: str = Field(description="Short German example sentence using the word")


class GeneratedExercise(BaseModel):
    exercise_type: Literal["lueckentext", "wahr_falsch", "schuettelsatz"]
    question_text: str
    correct_answer: str


class GeneratedLessonSchema(BaseModel):
    title: str
    reading_text: str = Field(description="4-5 paragraphs of German text, paragraphs separated by a blank line")
    vocabulary: list[VocabularyItem]
    grammar_explanation_pt_br: str
    exercises: list[GeneratedExercise] = Field(description="Exactly 6 exercises, mixing all three types")


# Gemini's type names -> the exercise_type values stored in the database / understood by the frontend.
EXERCISE_TYPE_MAP = {"lueckentext": "gap-fill", "wahr_falsch": "true-false", "schuettelsatz": "scrambled"}

LESSON_SYSTEM = """You are an experienced German teacher writing lessons for a Brazilian adult learner \
who loves German history, the Bundeswehr, military history and STEM. \
The app grades answers by exact comparison (ignoring only upper/lower case, extra spaces and, \
for Schüttelsätze, the final punctuation mark), so every exercise must have exactly ONE correct answer.

Exercise formats:
- "lueckentext": one German sentence with exactly one gap written as ___ (three underscores), \
followed by a hint in parentheses, e.g. "Der Soldat stellt das Gewehr in ___ Schrank. (der)". \
correct_answer is only the missing word(s), e.g. "den". The hint must never be identical to the answer.
- "wahr_falsch": one German statement about the reading text or about the grammar rule. \
correct_answer is exactly "wahr" or "falsch".
- "schuettelsatz": the words of ONE German sentence in scrambled order, separated by " / ", \
and the word that must stand first marked with an arrow, e.g. \
"→ Gestern / die Rekruten / marschierten / zur Kaserne". \
correct_answer is the full correct sentence, e.g. "Gestern marschierten die Rekruten zur Kaserne." \
Choose sentences where, once the first word is fixed, only ONE word order is correct.

Write correct, natural standard German, historically accurate content, and stay at the requested CEFR level."""


def generate_next_lesson(curriculum_node, user_weak_topics: list[str]) -> GeneratedLessonSchema:
    """Ask Gemini for a complete lesson for `curriculum_node` (a models.CurriculumNode).

    `user_weak_topics` are grammar topics the learner recently got wrong; the lesson
    reinforces them subtly (a few sentences / exercises), without changing its main focus.
    Returns the validated lesson with unusable exercises removed. Map the exercise types
    to the database values with EXERCISE_TYPE_MAP before saving.
    """
    weak = ", ".join(t for t in user_weak_topics if t) or "none recorded yet"
    prompt = (
        f"Write an engaging German lesson for CEFR level {curriculum_node.level}.\n\n"
        f"Lesson {curriculum_node.order_index}: {curriculum_node.topic_title}\n"
        f"Historical / military / STEM theme: {curriculum_node.historical_military_theme}\n"
        f"Main grammar focus: {curriculum_node.grammar_focus}\n"
        f"The learner's recent weak grammar topics: {weak}\n\n"
        "Requirements:\n"
        "- title: a short German lesson title.\n"
        "- reading_text: 4 to 5 paragraphs in German telling a vivid, historically accurate story about the "
        "theme. Use the main grammar focus many times, naturally. Also weave in a few sentences that "
        "subtly practise the learner's weak topics (if any), without making them the focus.\n"
        "- vocabulary: 8 to 12 important words from the text (nouns with article), translated into "
        "Brazilian Portuguese, each with a short German example sentence.\n"
        "- grammar_explanation_pt_br: a clear explanation of the main grammar focus in Brazilian Portuguese, "
        "with rules, a small table or list of forms if useful, and German examples taken from the text.\n"
        "- exercises: exactly 6 exercises — 2 lueckentext, 2 wahr_falsch and 2 schuettelsatz — that test the "
        "main grammar focus and the text's content; at least one exercise should also touch a weak topic."
    )
    lesson = _generate_json(prompt, GeneratedLessonSchema, system=LESSON_SYSTEM)

    exercises = []
    for ex in lesson.exercises:
        question, answer = ex.question_text.strip(), ex.correct_answer.strip()
        if not question or not answer:
            continue
        if ex.exercise_type == "lueckentext":
            if "___" not in question:
                continue
            hint = re.search(r"\(([^()]*)\)\s*$", question)
            if hint and hint.group(1).strip().casefold() == answer.casefold():
                continue  # the hint gives the answer away
        elif ex.exercise_type == "wahr_falsch":
            answer = answer.lower()
            if answer not in ("wahr", "falsch"):
                continue
        elif ex.exercise_type == "schuettelsatz":
            if " / " not in question:
                continue
        exercises.append(GeneratedExercise(exercise_type=ex.exercise_type, question_text=question, correct_answer=answer))
    if len(exercises) < 4 or not lesson.reading_text.strip():
        raise AIServiceError(502, "Gemini's lesson was incomplete (too few usable exercises). Please try again.")
    lesson.exercises = exercises
    return lesson
