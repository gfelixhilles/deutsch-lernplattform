"""FastAPI application: health check, lessons, exercises and attempts."""

import json
import logging
import re
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import Body, Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import TypeAdapter, ValidationError
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload
from sqlmodel import Field, Session, SQLModel, select

from curriculum import seed_curriculum
from database import STORAGE_DIR, create_db_and_tables, engine, get_session
from models import (
    Attempt,
    AttemptCreate,
    AttemptResult,
    CurriculumNode,
    CurriculumNodeRead,
    Exercise,
    ExerciseCreate,
    Lesson,
    LessonRead,
    LessonTrial,
    LessonWithExercises,
    ReviewRequest,
    ReviewResponse,
    SrsDue,
    TrialRead,
)
from srs_service import card_read, create_cards_for_lesson, deck_stats, due_cards, process_review, seed_completed_lessons
from ai_service import (
    FREE_WRITING_PASS_SCORE,
    AIServiceError,
    FreeTextCorrection,
    correct_german_text,
    extract_pdf_text,
    generate_exercises_from_text,
    sentence_words,
)
from lesson_upgrade import create_lesson_for_node, upgrade_lesson
from generator import GeneratedLesson, GenerationError, generate_exercises
from local_generator import generate_exercises_locally
from stats import Stats, compute_stats

log = logging.getLogger("uvicorn.error")

LEVELS = {"A1", "A2", "B1", "B2", "C1", "C2"}
EXERCISE_TYPES = {"gap-fill", "translation", "true-false"}
MAX_PDF_BYTES = 50 * 1024 * 1024  # 50 MB
PDF_DIR = STORAGE_DIR / "pdfs"
REVIEW_INTERVAL = timedelta(days=7)  # a completed curriculum lesson is due for review after this


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Runs once at startup: make sure tables and the storage folder exist.
    create_db_and_tables()
    with Session(engine) as session:
        seed_curriculum(session)  # inserts only missing nodes
        seeded = seed_completed_lessons(session)  # flashcards for lessons completed before the SRS existed
        if seeded:
            log.info("SRS: %d review cards created for already completed lessons", seeded)
    (STORAGE_DIR / "pdfs").mkdir(parents=True, exist_ok=True)
    yield


app = FastAPI(title="Deutsch Lernplattform API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    # Any port on this machine: Vite moves to 5174, 5175, ... when 5173 is already taken.
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Serve lesson PDFs: backend/storage/pdfs/x.pdf -> http://localhost:8000/files/pdfs/x.pdf
STORAGE_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/files", StaticFiles(directory=STORAGE_DIR), name="files")


def normalize(text: str) -> str:
    """Lowercase, trim and collapse runs of whitespace into one space."""
    return re.sub(r"\s+", " ", text).strip().casefold()


def is_answer_correct(exercise: "Exercise", user_answer: str) -> bool:
    """Deterministic grading of every format except "free-writing" (see create_attempt)."""
    given, expected = normalize(user_answer), normalize(exercise.correct_answer)
    if exercise.exercise_type == "scrambled":
        # Schüttelsatz: only the ORDER of the words counts - the word chips carry no punctuation.
        given, expected = " ".join(sentence_words(given)), " ".join(sentence_words(expected))
    return given == expected


@app.get("/api/health")
def health_check() -> dict:
    return {"status": "ok"}


@app.get("/api/lessons", response_model=list[LessonRead])
def list_lessons(session: Session = Depends(get_session)):
    return session.exec(select(Lesson).order_by(Lesson.level, Lesson.id)).all()


def _load_lesson(lesson_id: int, session: Session) -> Lesson:
    lesson = session.exec(
        select(Lesson).where(Lesson.id == lesson_id).options(selectinload(Lesson.exercises))
    ).first()
    if lesson is None:
        raise HTTPException(status_code=404, detail="Lesson not found")
    return lesson


@app.get("/api/lessons/{lesson_id}", response_model=LessonWithExercises)
def get_lesson(lesson_id: int, session: Session = Depends(get_session)):
    """A lesson with its exercises - always in the rich format.

    A lesson still in an older format (no reading sections / grammar diagram, or not all five
    exercise formats) is upgraded with Gemini BEFORE it is returned, and saved. That first request
    can take a few minutes; if Gemini fails, the lesson is returned as it is and the upgrade is
    tried again later. Plain `def`, so the slow call runs in a worker thread.
    """
    if session.get(Lesson, lesson_id) is None:
        raise HTTPException(status_code=404, detail="Lesson not found")
    upgrade_lesson(session, lesson_id)
    session.expire_all()
    return _load_lesson(lesson_id, session)


def _safe_pdf_name(original: Optional[str]) -> str:
    """Unique, filesystem-safe file name, keeping a readable part of the original."""
    stem = re.sub(r"[^A-Za-z0-9_-]+", "-", (original or "lesson").rsplit(".", 1)[0]).strip("-")
    return f"{uuid.uuid4().hex[:8]}-{(stem or 'lesson')[:60]}.pdf"


@app.post("/api/lessons", response_model=LessonWithExercises, status_code=201)
async def create_lesson(
    title: str = Form(..., min_length=1, max_length=200),
    grammar_topic: str = Form(..., min_length=1, max_length=200),
    level: str = Form(...),
    exercises: str = Form("[]", description="JSON list of {exercise_type, question_text, correct_answer}"),
    pdf: Optional[UploadFile] = File(None),
    session: Session = Depends(get_session),
):
    """Create a lesson from a multipart form: fields + optional PDF + exercises as JSON."""
    level = level.strip().upper()
    if level not in LEVELS:
        raise HTTPException(422, f"level must be one of {sorted(LEVELS)}")

    try:
        exercise_items = TypeAdapter(list[ExerciseCreate]).validate_json(exercises)
    except ValidationError as exc:
        raise HTTPException(422, f"Invalid exercises JSON: {exc.errors()[0]['msg']}")
    for i, item in enumerate(exercise_items, start=1):
        if item.exercise_type not in EXERCISE_TYPES:
            raise HTTPException(422, f"Exercise {i}: type must be one of {sorted(EXERCISE_TYPES)}")
        if not item.question_text.strip() or not item.correct_answer.strip():
            raise HTTPException(422, f"Exercise {i}: question and answer are required")
        if item.exercise_type == "true-false" and normalize(item.correct_answer) not in ("wahr", "falsch"):
            raise HTTPException(422, f"Exercise {i}: the answer of a Wahr/Falsch exercise must be 'wahr' or 'falsch'")

    pdf_rel_path = None
    if pdf is not None and pdf.filename:
        data = await pdf.read(MAX_PDF_BYTES + 1)
        if len(data) > MAX_PDF_BYTES:
            raise HTTPException(413, "PDF is larger than 50 MB")
        if not data.startswith(b"%PDF"):
            raise HTTPException(422, "The uploaded file is not a PDF")
        PDF_DIR.mkdir(parents=True, exist_ok=True)
        filename = _safe_pdf_name(pdf.filename)
        (PDF_DIR / filename).write_bytes(data)
        pdf_rel_path = f"pdfs/{filename}"

    lesson = Lesson(
        title=title.strip(),
        grammar_topic=grammar_topic.strip(),
        level=level,
        pdf_file_path=pdf_rel_path,
    )
    session.add(lesson)
    session.flush()
    for item in exercise_items:
        session.add(
            Exercise(
                lesson_id=lesson.id,
                exercise_type=item.exercise_type,
                question_text=item.question_text.strip(),
                correct_answer=item.correct_answer.strip(),
            )
        )
    session.commit()
    session.refresh(lesson)
    return _load_lesson(lesson.id, session)


def _read_uploaded_pdf(pdf: UploadFile) -> bytes:
    data = pdf.file.read(MAX_PDF_BYTES + 1)
    if len(data) > MAX_PDF_BYTES:
        raise HTTPException(413, "PDF is larger than 50 MB")
    if not data.startswith(b"%PDF"):
        raise HTTPException(422, "The uploaded file is not a PDF")
    return data


# Both generate endpoints return a draft that pre-fills the upload form - nothing
# is saved until POST /api/lessons. They are plain `def` (not async) so the slow
# work runs in a worker thread and doesn't block other requests.


@app.post("/api/lessons/generate/local", response_model=GeneratedLesson)
def generate_lesson_draft_locally(
    pdf: UploadFile = File(...),
    count: int = Form(10, ge=3, le=20),
):
    """Free & offline: build gap-fill exercises from the PDF's text with simple rules."""
    data = _read_uploaded_pdf(pdf)
    try:
        return generate_exercises_locally(data, count=count, filename=pdf.filename)
    except GenerationError as exc:
        raise HTTPException(exc.status_code, exc.message)


@app.post("/api/lessons/generate/ai", response_model=GeneratedLesson)
def generate_lesson_draft_with_claude(
    pdf: UploadFile = File(...),
    count: int = Form(10, ge=3, le=20),
    level: Optional[str] = Form(None),
):
    """On demand, costs API tokens: let Claude read the PDF and write exercises."""
    data = _read_uploaded_pdf(pdf)
    level_hint = level.strip().upper() if level and level.strip().upper() in LEVELS else None
    try:
        return generate_exercises(data, count=count, level_hint=level_hint)
    except GenerationError as exc:
        raise HTTPException(exc.status_code, exc.message)


class GenerateExercisesRequest(SQLModel):
    count: int = Field(default=5, ge=1, le=15)  # per type: 5 -> 5 gap-fill + 5 true/false
    level: Optional[str] = None  # defaults to the lesson's level


@app.post("/api/lessons/{lesson_id}/generate-exercises", response_model=LessonWithExercises)
def generate_lesson_exercises_with_gemini(
    lesson_id: int,
    payload: GenerateExercisesRequest = Body(default_factory=GenerateExercisesRequest),
    session: Session = Depends(get_session),
):
    """Gemini reads the lesson's PDF text, writes exercises, and they are SAVED to the lesson.

    Returns the updated lesson so the frontend can refresh its exercise list.
    Plain `def` so the slow API call runs in a worker thread.
    """
    lesson = session.get(Lesson, lesson_id)
    if lesson is None:
        raise HTTPException(404, "Lesson not found")
    if not lesson.pdf_file_path:
        raise HTTPException(422, "This lesson has no PDF to generate exercises from.")

    pdf_path = (STORAGE_DIR / lesson.pdf_file_path).resolve()
    if not pdf_path.is_relative_to(STORAGE_DIR.resolve()) or not pdf_path.is_file():
        raise HTTPException(422, "This lesson's PDF file is missing.")

    level = (payload.level or lesson.level).strip().upper()
    if level not in LEVELS:
        raise HTTPException(422, f"level must be one of {sorted(LEVELS)}")

    try:
        text = extract_pdf_text(pdf_path)
        new_exercises = generate_exercises_from_text(text, level=level, count=payload.count)
    except AIServiceError as exc:
        raise HTTPException(exc.status_code, exc.message)

    for ex in new_exercises:
        session.add(
            Exercise(
                lesson_id=lesson.id,
                exercise_type=ex.exercise_type,
                question_text=ex.question_text,
                correct_answer=ex.correct_answer,
            )
        )
    session.commit()
    session.expire_all()  # make sure the reload below includes the new rows
    return _load_lesson(lesson_id, session)


class FreeTextRequest(SQLModel):
    text: str = Field(min_length=1, max_length=5000)


@app.post("/api/exercises/correct-free-text", response_model=FreeTextCorrection)
def correct_free_text(payload: FreeTextRequest):
    """Gemini corrects a German paragraph: corrected text, score 0-10, feedback in pt-BR. Nothing is stored."""
    try:
        return correct_german_text(payload.text)
    except AIServiceError as exc:
        raise HTTPException(exc.status_code, exc.message)


@app.get("/api/stats", response_model=Stats)
def get_stats(tz_offset_minutes: int = 0, session: Session = Depends(get_session)):
    """Everything the progress dashboard needs, in one request.

    tz_offset_minutes = minutes EAST of UTC for the learner (e.g. +60 for Berlin in winter).
    """
    return compute_stats(session, tz_offset_minutes=max(-840, min(840, tz_offset_minutes)))


# ---------------------------------------------------------------------------
# Lesson trials ("Versuche") and answers
# ---------------------------------------------------------------------------


def _as_utc(ts):
    # SQLite drops the timezone; we always store UTC, so re-attach it.
    return ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)


def _attempt_result(attempt: Attempt, exercise: Exercise) -> AttemptResult:
    return AttemptResult(
        id=attempt.id,
        exercise_id=attempt.exercise_id,
        user_answer=attempt.user_answer,
        is_correct=attempt.is_correct,
        timestamp=_as_utc(attempt.timestamp),
        correct_answer=exercise.correct_answer,
        explanation_pt_br=exercise.explanation_pt_br,
        correction=_correction(attempt),
    )


def _correction(attempt: Attempt) -> Optional[dict]:
    try:
        data = json.loads(attempt.feedback_json) if attempt.feedback_json else None
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def _trial_read(session: Session, trial: LessonTrial) -> TrialRead:
    exercises = {e.id: e for e in session.exec(select(Exercise).where(Exercise.lesson_id == trial.lesson_id))}
    attempts = session.exec(select(Attempt).where(Attempt.trial_id == trial.id).order_by(Attempt.id)).all()
    return TrialRead(
        id=trial.id,
        lesson_id=trial.lesson_id,
        started_at=_as_utc(trial.started_at),
        exercise_count=len(exercises),
        answers=[_attempt_result(a, exercises[a.exercise_id]) for a in attempts if a.exercise_id in exercises],
    )


@app.post("/api/lessons/{lesson_id}/trials", response_model=TrialRead, status_code=201)
def start_trial(lesson_id: int, session: Session = Depends(get_session)):
    """Start a new try of a lesson: every exercise can be answered once again."""
    if session.get(Lesson, lesson_id) is None:
        raise HTTPException(404, "Lesson not found")
    trial = LessonTrial(lesson_id=lesson_id)
    session.add(trial)
    session.commit()
    session.refresh(trial)
    return _trial_read(session, trial)


@app.get("/api/lessons/{lesson_id}/trials/latest", response_model=Optional[TrialRead])
def latest_trial(lesson_id: int, session: Session = Depends(get_session)):
    """The most recent try of a lesson (with its answers), or null if you never started one."""
    if session.get(Lesson, lesson_id) is None:
        raise HTTPException(404, "Lesson not found")
    trial = session.exec(
        select(LessonTrial).where(LessonTrial.lesson_id == lesson_id).order_by(LessonTrial.id.desc())
    ).first()
    return _trial_read(session, trial) if trial else None


@app.post("/api/attempts", response_model=AttemptResult, status_code=201)
def create_attempt(payload: AttemptCreate, session: Session = Depends(get_session)):
    """Save ONE answer to an exercise within a lesson trial. A second answer to the
    same exercise in the same trial is refused (409) - start a new trial instead.

    Lückentext, Wahr/Falsch, Multiple Choice and Schüttelsatz are graded by comparison with the
    stored answer. Freies Schreiben goes to the Gemini tutor (correct_german_text) and counts as
    correct from FREE_WRITING_PASS_SCORE (6/10) on; its correction is saved with the answer.
    """
    exercise = session.get(Exercise, payload.exercise_id)
    if exercise is None:
        raise HTTPException(status_code=404, detail="Exercise not found")
    trial = session.get(LessonTrial, payload.trial_id)
    if trial is None:
        raise HTTPException(404, "Trial not found")
    if trial.lesson_id != exercise.lesson_id:
        raise HTTPException(422, "This exercise does not belong to the trial's lesson")
    if not payload.user_answer.strip():
        raise HTTPException(422, "The answer is empty")

    already = "You already answered this exercise in this try. Start a new try (Lektion wiederholen) to answer again."
    if session.exec(
        select(Attempt).where(Attempt.trial_id == trial.id, Attempt.exercise_id == exercise.id)
    ).first():
        raise HTTPException(409, already)

    feedback_json = None
    if exercise.exercise_type == "free-writing":
        lesson = session.get(Lesson, exercise.lesson_id)
        try:  # nothing is saved if the tutor is unreachable - the learner can simply submit again
            correction = correct_german_text(
                payload.user_answer, task=exercise.question_text, grammar_focus=lesson.grammar_topic, level=lesson.level
            )
        except AIServiceError as exc:
            raise HTTPException(exc.status_code, exc.message)
        is_correct = correction.score >= FREE_WRITING_PASS_SCORE
        feedback_json = correction.model_dump_json()
    else:
        is_correct = is_answer_correct(exercise, payload.user_answer)

    attempt = Attempt(
        exercise_id=exercise.id,
        user_answer=payload.user_answer,
        is_correct=is_correct,
        trial_id=trial.id,
        feedback_json=feedback_json,
    )
    session.add(attempt)
    try:
        session.commit()
    except IntegrityError:  # two submits at the same moment: the unique index catches it
        session.rollback()
        raise HTTPException(409, already)
    session.refresh(attempt)
    result = _attempt_result(attempt, exercise)

    # Auto-progression: was this the answer that finished a curriculum lesson with 100%?
    # (The answer is already saved, so a Gemini failure below never loses it.)
    if attempt.is_correct and _trial_is_perfect(session, trial):
        # Every lesson finished with 100% feeds the spaced-repetition deck (cards due tomorrow).
        try:
            create_cards_for_lesson(session, session.get(Lesson, trial.lesson_id))
        except Exception:  # the deck is a bonus - never fail the answer because of it
            session.rollback()
            log.exception("SRS: could not create review cards for lesson %d", trial.lesson_id)
        node = session.exec(select(CurriculumNode).where(CurriculumNode.lesson_id == trial.lesson_id)).first()
        if node is not None:
            _advance_curriculum(session, node, result)
    return result


# ---------------------------------------------------------------------------
# Curriculum & automatic progression
# ---------------------------------------------------------------------------

def _trial_is_perfect(session: Session, trial: LessonTrial) -> bool:
    """True when every exercise of the trial's lesson has been answered correctly in this trial."""
    exercise_ids = set(session.exec(select(Exercise.id).where(Exercise.lesson_id == trial.lesson_id)).all())
    correct_ids = set(
        session.exec(select(Attempt.exercise_id).where(Attempt.trial_id == trial.id, Attempt.is_correct == True)).all()  # noqa: E712
    )
    return bool(exercise_ids) and exercise_ids <= correct_ids


def _advance_curriculum(session: Session, node: CurriculumNode, result: AttemptResult) -> None:
    """Mark `node` completed (review due in 7 days), unlock the next node and make sure
    its lesson exists. Fills the progression fields of `result`."""
    now = datetime.now(timezone.utc)
    node.is_completed = True
    node.completed_at = node.completed_at or now
    node.next_review_date = now + REVIEW_INTERVAL  # a repeated 100% pushes the review back again
    session.add(node)
    next_node = session.exec(
        select(CurriculumNode).where(CurriculumNode.order_index > node.order_index).order_by(CurriculumNode.order_index)
    ).first()
    if next_node is not None:
        next_node.is_unlocked = True
        session.add(next_node)
    session.commit()

    result.lesson_completed = True
    if next_node is None:
        result.curriculum_finished = True
        return
    try:
        result.next_lesson_id = create_lesson_for_node(session, next_node)
    except AIServiceError as exc:
        session.rollback()
        result.generation_error = (
            f"{exc.message} You can retry with POST /api/curriculum/{next_node.id}/generate-lesson."
        )


@app.get("/api/curriculum", response_model=list[CurriculumNodeRead])
def list_curriculum(session: Session = Depends(get_session)):
    """The learning path in order, with unlock/completion status and the generated lesson ids."""
    nodes = session.exec(select(CurriculumNode).order_by(CurriculumNode.order_index)).all()
    out = []
    for node in nodes:  # SQLite drops the timezone; we always store UTC
        item = CurriculumNodeRead.model_validate(node)
        item.next_review_date = item.next_review_date and _as_utc(item.next_review_date)
        item.completed_at = item.completed_at and _as_utc(item.completed_at)
        out.append(item)
    return out


@app.post("/api/curriculum/{node_id}/generate-lesson", response_model=LessonWithExercises)
def generate_curriculum_lesson(node_id: int, session: Session = Depends(get_session)):
    """Generate the lesson of an UNLOCKED node (e.g. node 1 to start, or a retry after a
    failed automatic generation). Returns the existing lesson if it was generated already."""
    node = session.get(CurriculumNode, node_id)
    if node is None:
        raise HTTPException(404, "Curriculum node not found")
    if not node.is_unlocked:
        raise HTTPException(409, "This curriculum step is still locked - complete the previous lesson with 100% first.")
    try:
        lesson_id = create_lesson_for_node(session, node)
    except AIServiceError as exc:
        raise HTTPException(exc.status_code, exc.message)
    return _load_lesson(lesson_id, session)


# ---------------------------------------------------------------------------
# Spaced repetition (SM-2) - see srs_service.py
# ---------------------------------------------------------------------------

@app.get("/api/srs/due", response_model=SrsDue)
def srs_due(session: Session = Depends(get_session)):
    """All cards due now (the longest-overdue first) plus deck statistics."""
    stats = deck_stats(session)
    return SrsDue(**stats.model_dump(), cards=due_cards(session))


@app.post("/api/srs/review/{card_id}", response_model=ReviewResponse)
def srs_review(card_id: int, payload: ReviewRequest, session: Session = Depends(get_session)):
    """Rate one card: 1 Again · 2 Hard · 3 Good · 4 Easy. Returns the rescheduled card,
    the updated statistics and the next due card."""
    try:
        card = process_review(session, card_id, payload.rating)
    except LookupError as exc:
        raise HTTPException(404, str(exc))
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    lesson = session.get(Lesson, card.lesson_id)
    upcoming = due_cards(session, limit=1, exclude_id=card.id)
    return ReviewResponse(
        card=card_read(card, lesson.title if lesson else ""),
        stats=deck_stats(session),
        next_card=upcoming[0] if upcoming else None,
    )
