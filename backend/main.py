"""FastAPI application: health check, lessons, exercises and attempts."""

import re
import uuid
from contextlib import asynccontextmanager
from datetime import timezone
from typing import Optional

from fastapi import Body, Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import TypeAdapter, ValidationError
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload
from sqlmodel import Field, Session, SQLModel, select

from database import STORAGE_DIR, create_db_and_tables, get_session
from models import (
    Attempt,
    AttemptCreate,
    AttemptResult,
    Exercise,
    ExerciseCreate,
    Lesson,
    LessonRead,
    LessonTrial,
    LessonWithExercises,
    TrialRead,
)
from ai_service import (
    AIServiceError,
    FreeTextCorrection,
    correct_german_text,
    extract_pdf_text,
    generate_exercises_from_text,
)
from generator import GeneratedLesson, GenerationError, generate_exercises
from local_generator import generate_exercises_locally
from stats import Stats, compute_stats

LEVELS = {"A1", "A2", "B1", "B2", "C1", "C2"}
EXERCISE_TYPES = {"gap-fill", "translation", "true-false"}
MAX_PDF_BYTES = 50 * 1024 * 1024  # 50 MB
PDF_DIR = STORAGE_DIR / "pdfs"


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Runs once at startup: make sure tables and the storage folder exist.
    create_db_and_tables()
    (STORAGE_DIR / "pdfs").mkdir(parents=True, exist_ok=True)
    yield


app = FastAPI(title="Deutsch Lernplattform API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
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


@app.get("/api/health")
def health_check() -> dict:
    return {"status": "ok"}


@app.get("/api/lessons", response_model=list[LessonRead])
def list_lessons(session: Session = Depends(get_session)):
    return session.exec(select(Lesson).order_by(Lesson.level, Lesson.id)).all()


@app.get("/api/lessons/{lesson_id}", response_model=LessonWithExercises)
def get_lesson(lesson_id: int, session: Session = Depends(get_session)):
    lesson = session.exec(
        select(Lesson).where(Lesson.id == lesson_id).options(selectinload(Lesson.exercises))
    ).first()
    if lesson is None:
        raise HTTPException(status_code=404, detail="Lesson not found")
    return lesson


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
    return get_lesson(lesson.id, session)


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
    return get_lesson(lesson_id, session)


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
    )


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
    same exercise in the same trial is refused (409) - start a new trial instead."""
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

    attempt = Attempt(
        exercise_id=exercise.id,
        user_answer=payload.user_answer,
        is_correct=normalize(payload.user_answer) == normalize(exercise.correct_answer),
        trial_id=trial.id,
    )
    session.add(attempt)
    try:
        session.commit()
    except IntegrityError:  # two submits at the same moment: the unique index catches it
        session.rollback()
        raise HTTPException(409, already)
    session.refresh(attempt)
    return _attempt_result(attempt, exercise)
