"""Generate exercises from a lesson PDF with Claude.

The PDF is sent to the Claude API as a base64 "document" block - Claude reads
the text, tables and images itself, so no PDF-parsing library is needed and
scanned PDFs work too. A JSON schema (structured outputs) forces the reply into
exactly the shape our upload form expects.

It only runs when you click "Mit Claude verbessern" - the free rule-based
generator in local_generator.py handles new PDFs automatically.

Configuration (backend/.env or environment):
    ANTHROPIC_API_KEY   required - your Claude API key
    CLAUDE_MODEL        optional - defaults to claude-haiku-5-5 (cheapest);
                        e.g. claude-opus-5-5 for higher quality at ~40x the price
"""

import base64
import json
import os
from pathlib import Path
from typing import Literal, Optional

import anthropic
from dotenv import load_dotenv
from pydantic import BaseModel, ValidationError

# Load backend/.env (if it exists) into the environment, so the key never lives in code.
load_dotenv(Path(__file__).resolve().parent / ".env")

MODEL = os.getenv("CLAUDE_MODEL", "claude-haiku-5-5")

# Models that support server-side refusal fallbacks. Haiku doesn't, so for it a
# (rare) refusal is simply reported to the user.
MODELS_WITH_FALLBACK = {"claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"}

# The API accepts requests up to 32 MB. Base64 makes files ~33 % bigger,
# so 24 MB of PDF is the most we can send in one request.
MAX_PDF_BYTES_FOR_AI = 24 * 1024 * 1024


class GenerationError(Exception):
    """A problem we can explain to the user. status_code becomes the HTTP status."""

    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.message = message


class GeneratedExercise(BaseModel):
    exercise_type: Literal["gap-fill", "translation"]
    question_text: str
    correct_answer: str


class GeneratedLesson(BaseModel):
    """A draft lesson that pre-fills the upload form (from Claude or the local generator)."""

    title: str  # may be "" when the local generator can't find one
    grammar_topic: str  # may be ""
    level: Optional[Literal["A1", "A2", "B1", "B2", "C1", "C2"]] = None
    exercises: list[GeneratedExercise]


# JSON schema for structured outputs: the model's reply is guaranteed to match it.
OUTPUT_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string", "description": "Short lesson title in German, e.g. 'Lektion 3: Der Dativ'"},
        "grammar_topic": {"type": "string", "description": "The main grammar topic in German"},
        "level": {"type": "string", "enum": ["A1", "A2", "B1", "B2", "C1", "C2"]},
        "exercises": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "exercise_type": {"type": "string", "enum": ["gap-fill", "translation"]},
                    "question_text": {"type": "string"},
                    "correct_answer": {"type": "string"},
                },
                "required": ["exercise_type", "question_text", "correct_answer"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["title", "grammar_topic", "level", "exercises"],
    "additionalProperties": False,
}

SYSTEM_PROMPT = """You are an experienced teacher of German as a foreign language. \
You turn a learner's lesson material (a PDF) into practice exercises for a personal study app.

The app checks answers automatically: the learner's answer must equal correct_answer, \
ignoring only upper/lower case and extra spaces. Punctuation and every other character count. \
So every exercise needs exactly one correct answer - avoid anything where a synonym, \
another word order or an alternative form would also be right, because the app would mark a \
correct learner wrong.

Exercise types:
- "gap-fill": one German sentence with exactly one gap written as ___ (three underscores). \
After the sentence, put the hint the learner needs in parentheses, e.g. the base form of the \
word or the article: "Ich fahre mit ___ Bus. (der)". correct_answer is only the missing word \
or words, e.g. "dem".
- "translation": a short English sentence to translate into German. Keep it short and \
concrete so that one German translation is clearly the expected one, and end the German \
correct_answer with the same punctuation mark as the English sentence.

Base the exercises on what the PDF actually teaches: its grammar points, vocabulary and \
example sentences. Practise the main topic most, mix both exercise types (roughly two thirds \
gap-fill), go from easier to harder, and do not copy the PDF's own example sentences word for \
word - create new sentences that use the same rule. Use correct, natural, standard German \
(neue Rechtschreibung). Write title and grammar_topic in German. Pick the CEFR level the \
material is aimed at."""


def generate_exercises(pdf_bytes: bytes, count: int = 10, level_hint: str | None = None) -> GeneratedLesson:
    """Ask Claude to read the PDF and propose a lesson title, topic, level and exercises."""
    if len(pdf_bytes) > MAX_PDF_BYTES_FOR_AI:
        raise GenerationError(413, "This PDF is too large to analyse (max. 24 MB). Split it or add exercises by hand.")

    try:
        client = anthropic.Anthropic()  # reads ANTHROPIC_API_KEY from the environment
    except anthropic.AnthropicError:
        raise GenerationError(
            503, "No Claude API key configured. Add ANTHROPIC_API_KEY to backend/.env and restart the backend."
        )

    instruction = f"Create exactly {count} exercises from this lesson."
    if level_hint:
        instruction += f" The learner is studying at level {level_hint}; pitch the exercises at that level."

    request = dict(
        model=MODEL,
        max_tokens=16000,
        system=SYSTEM_PROMPT,
        messages=[
            {
                "role": "user",
                "content": [
                    {
                        "type": "document",
                        "source": {
                            "type": "base64",
                            "media_type": "application/pdf",
                            "data": base64.standard_b64encode(pdf_bytes).decode("ascii"),
                        },
                    },
                    {"type": "text", "text": instruction},
                ],
            }
        ],
        output_config={
            "effort": "medium",
            "format": {"type": "json_schema", "schema": OUTPUT_SCHEMA},
        },
    )

    try:
        # Streaming protects long PDF analyses from HTTP timeouts; we only need the final message.
        if MODEL in MODELS_WITH_FALLBACK:
            # If a safety classifier declines, retry on Anthropic's recommended fallback model.
            stream_ctx = client.beta.messages.stream(
                **request, betas=["server-side-fallback-2026-07-01"], fallbacks="default"
            )
        else:
            stream_ctx = client.messages.stream(**request)
        with stream_ctx as stream:
            response = stream.get_final_message()
    except TypeError as e:
        # The SDK raises TypeError("Could not resolve authentication method...") when no key is set.
        if "authentication" not in str(e):
            raise
        raise GenerationError(
            503, "No Claude API key configured. Add ANTHROPIC_API_KEY to backend/.env and restart the backend."
        )
    except anthropic.AuthenticationError:
        raise GenerationError(503, "The Claude API key was rejected. Check ANTHROPIC_API_KEY in backend/.env.")
    except anthropic.PermissionDeniedError:
        raise GenerationError(503, "This Claude API key is not allowed to use this model.")
    except anthropic.RateLimitError:
        raise GenerationError(503, "Claude's rate limit was reached. Please wait a minute and try again.")
    except anthropic.BadRequestError as e:
        raise GenerationError(422, f"Claude could not process this PDF: {e.message}")
    except anthropic.APIStatusError as e:
        raise GenerationError(502, f"Claude API error ({e.status_code}). Please try again later.")
    except anthropic.APIConnectionError:
        raise GenerationError(502, "Could not reach the Claude API. Check your internet connection.")

    if response.stop_reason == "refusal":
        raise GenerationError(422, "Claude declined to analyse this PDF. Please add the exercises by hand.")
    if response.stop_reason == "max_tokens":
        raise GenerationError(502, "The answer was cut off. Try again with fewer exercises.")

    text = next((block.text for block in response.content if block.type == "text"), None)
    if text is None:
        raise GenerationError(502, "Claude returned no exercises. Please try again.")
    try:
        lesson = GeneratedLesson.model_validate(json.loads(text))
    except (json.JSONDecodeError, ValidationError):
        raise GenerationError(502, "Claude's answer was not in the expected format. Please try again.")

    # Drop anything unusable (empty fields, gap-fill without a gap).
    lesson.exercises = [
        ex
        for ex in lesson.exercises
        if ex.question_text.strip()
        and ex.correct_answer.strip()
        and (ex.exercise_type != "gap-fill" or "___" in ex.question_text)
    ][:count]
    return lesson
