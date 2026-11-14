"""Database tables (SQLModel) and API response schemas."""

from datetime import datetime, timezone
from typing import Optional

from sqlmodel import Field, Relationship, SQLModel


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# Tables
# ---------------------------------------------------------------------------


class Lesson(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    title: str
    grammar_topic: str
    level: str = Field(index=True)  # e.g. "A2", "B1"
    pdf_file_path: Optional[str] = None  # relative to backend/storage/

    exercises: list["Exercise"] = Relationship(back_populates="lesson")


class LessonTrial(SQLModel, table=True):
    """One run through a lesson ("Versuch"). Each exercise can be answered ONCE per trial;
    to answer again you start a new trial. Every answer stays saved as an Attempt."""

    id: Optional[int] = Field(default=None, primary_key=True)
    lesson_id: int = Field(foreign_key="lesson.id", index=True)
    started_at: datetime = Field(default_factory=utc_now)


class Exercise(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    lesson_id: int = Field(foreign_key="lesson.id", index=True)
    exercise_type: str  # "gap-fill" | "translation" | "true-false"
    question_text: str
    correct_answer: str

    lesson: Optional[Lesson] = Relationship(back_populates="exercises")
    attempts: list["Attempt"] = Relationship(back_populates="exercise")


class Attempt(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    exercise_id: int = Field(foreign_key="exercise.id", index=True)
    user_answer: str
    is_correct: bool
    timestamp: datetime = Field(default_factory=utc_now)
    # The lesson trial this answer belongs to. NULL for answers given before trials existed.
    trial_id: Optional[int] = Field(default=None, foreign_key="lessontrial.id", index=True)

    exercise: Optional[Exercise] = Relationship(back_populates="attempts")


# ---------------------------------------------------------------------------
# API schemas (what goes in / out over HTTP)
# ---------------------------------------------------------------------------


class LessonRead(SQLModel):
    id: int
    title: str
    grammar_topic: str
    level: str
    pdf_file_path: Optional[str]


class ExerciseRead(SQLModel):
    """An exercise as sent to the client — WITHOUT the correct answer."""

    id: int
    lesson_id: int
    exercise_type: str
    question_text: str


class LessonWithExercises(LessonRead):
    exercises: list[ExerciseRead] = []


class ExerciseCreate(SQLModel):
    """One exercise sent along with a lesson upload."""

    exercise_type: str
    question_text: str
    correct_answer: str


class AttemptCreate(SQLModel):
    exercise_id: int
    user_answer: str
    trial_id: int  # the lesson trial (POST /api/lessons/{id}/trials) this answer belongs to


class AttemptResult(SQLModel):
    id: int
    exercise_id: int
    user_answer: str
    is_correct: bool
    timestamp: datetime
    correct_answer: str  # revealed only after the user has answered


class TrialRead(SQLModel):
    """A lesson trial with the answers given so far (used to resume after a reload)."""

    id: int
    lesson_id: int
    started_at: datetime
    exercise_count: int  # exercises the lesson has now
    answers: list[AttemptResult]
