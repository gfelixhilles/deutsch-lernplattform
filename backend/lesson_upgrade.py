"""Saving generated lessons and bringing older ones up to the current format.

Every lesson without a PDF is a "rich" lesson: illustrated reading sections, Mermaid grammar
diagram, colour-coded vocabulary and the five-format exercise suite. Lessons written by an older
version are upgraded automatically - when they are opened (GET /api/lessons/{id}) or all at
once with upgrade_existing_lessons.py. Existing exercises and saved answers are always kept.
"""

import json
import logging
import threading
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from sqlmodel import Session, select

from ai_service import (
    EXERCISE_MINIMUM,
    EXERCISE_TYPE_MAP,
    AIServiceError,
    GeneratedExercise,
    generate_missing_exercises,
    generate_next_lesson,
    lesson_columns,
)
from models import Attempt, CurriculumNode, Exercise, Lesson

log = logging.getLogger("uvicorn.error")

WEAK_TOPICS_LOOKBACK = timedelta(days=30)
# After an upgrade attempt (failed, or still incomplete) the same lesson is left alone this long,
# so that opening it again does not start one slow Gemini request after another.
UPGRADE_COOLDOWN_SECONDS = 15 * 60

# Lesson generation takes a while; this keeps two requests from generating or upgrading the
# same lesson twice at the same moment (one learner, so serialising them all is fine).
generation_lock = threading.Lock()
_last_upgrade_attempt: dict[int, float] = {}


def weak_topics(session: Session, limit: int = 3) -> list[str]:
    """Grammar topics of the lessons with the most wrong answers in the last 30 days."""
    since = datetime.now(timezone.utc) - WEAK_TOPICS_LOOKBACK
    rows = session.exec(
        select(Lesson.grammar_topic)
        .join(Exercise, Exercise.lesson_id == Lesson.id)
        .join(Attempt, Attempt.exercise_id == Exercise.id)
        .where(Attempt.is_correct == False, Attempt.timestamp >= since)  # noqa: E712
    ).all()
    return [topic for topic, _ in Counter(rows).most_common(limit)]


def add_exercises(session: Session, lesson_id: int, exercises: list[GeneratedExercise]) -> None:
    """Add generated exercises to a lesson (no commit)."""
    for ex in exercises:
        session.add(
            Exercise(
                lesson_id=lesson_id,
                exercise_type=EXERCISE_TYPE_MAP[ex.exercise_type],
                question_text=ex.question_text,
                correct_answer=ex.correct_answer,
                options_json=json.dumps(ex.options, ensure_ascii=False) if ex.options else None,
                scrambled_words_json=json.dumps(ex.scrambled_words, ensure_ascii=False) if ex.scrambled_words else None,
                explanation_pt_br=ex.explanation_pt_br or None,
            )
        )


def _exercises(session: Session, lesson_id: int) -> list[Exercise]:
    return list(session.exec(select(Exercise).where(Exercise.lesson_id == lesson_id).order_by(Exercise.id)).all())


def lacks_rich_content(lesson: Lesson) -> bool:
    """A lesson without a PDF whose reading sections or grammar diagram are missing (legacy format)."""
    if lesson.pdf_file_path:
        return False  # its reading material is the PDF
    try:
        sections = json.loads(lesson.reading_sections_json or "[]")
    except ValueError:
        sections = []
    return not sections or not (lesson.grammar_diagram_mermaid or "").strip()


def missing_exercises(lesson: Lesson, exercises: list[Exercise]) -> dict[str, int]:
    """Gemini type -> how many exercises of that format the lesson is short of (EXERCISE_MINIMUM)."""
    if lesson.pdf_file_path:
        return {}
    have = Counter(e.exercise_type for e in exercises)
    missing = {kind: n - have[EXERCISE_TYPE_MAP[kind]] for kind, n in EXERCISE_MINIMUM.items()}
    return {kind: n for kind, n in missing.items() if n > 0}


def needs_upgrade(session: Session, lesson: Lesson) -> bool:
    return lacks_rich_content(lesson) or bool(missing_exercises(lesson, _exercises(session, lesson.id)))


def create_lesson_for_node(session: Session, node: CurriculumNode) -> int:
    """Generate (via Gemini) and save the lesson of `node`; returns the lesson id.

    Does nothing if the node already has a lesson. Raises AIServiceError on failure.
    """
    with generation_lock:
        session.refresh(node)  # another request may have generated it while we waited
        if node.lesson_id is not None:
            return node.lesson_id

        generated = generate_next_lesson(node, weak_topics(session))
        lesson = Lesson(
            title=f"Lektion {node.order_index}: {generated.title.strip()}",
            grammar_topic=node.grammar_focus,
            level=node.level,
            **lesson_columns(generated),  # also fetches the Wikimedia images
        )
        session.add(lesson)
        session.flush()
        add_exercises(session, lesson.id, generated.exercises)
        node.lesson_id = lesson.id
        node.is_unlocked = True
        session.add(node)
        session.commit()
        lesson_id = lesson.id
    # Gemini sometimes writes an exercise the app cannot grade (it is dropped): fill the gap now.
    upgrade_lesson(session, lesson_id)
    return lesson_id


def upgrade_lesson(session: Session, lesson_id: int, force: bool = False) -> list[str]:
    """Bring one lesson up to the current format, if it needs it. Never raises.

    - no rich content yet: the full generator rewrites title, reading sections, vocabulary, grammar
      explanation + diagram, photos and illustrations, and adds the exercise formats that are missing;
    - rich content, but not all five exercise formats: only the missing exercises are written.

    The lesson keeps its id, its existing exercises and every saved answer. Returns what was
    done, as short notes (empty: nothing to do, the cooldown is running, or Gemini failed -
    then the lesson stays exactly as it was).
    """
    done: list[str] = []
    lesson = session.get(Lesson, lesson_id)
    if lesson is None or lesson.pdf_file_path or not needs_upgrade(session, lesson):
        return done
    last = _last_upgrade_attempt.get(lesson_id)
    if not force and last is not None and time.monotonic() - last < UPGRADE_COOLDOWN_SECONDS:
        return done

    with generation_lock:
        session.expire_all()  # another request may have upgraded it while we waited for the lock
        lesson = session.get(Lesson, lesson_id)
        if lesson is None:
            return done
        exercises = _exercises(session, lesson_id)
        missing = missing_exercises(lesson, exercises)
        rewrite = lacks_rich_content(lesson)
        if not rewrite and not missing:
            return done
        _last_upgrade_attempt[lesson_id] = time.monotonic()
        try:
            weak = weak_topics(session)
            if rewrite:
                node = session.exec(select(CurriculumNode).where(CurriculumNode.lesson_id == lesson_id)).first()
                # A lesson outside the curriculum has no node: its title and topic describe it instead.
                source = node or SimpleNamespace(
                    order_index=None,
                    topic_title=lesson.title,
                    historical_military_theme=lesson.title,
                    grammar_focus=lesson.grammar_topic,
                    level=lesson.level,
                )
                generated = generate_next_lesson(source, weak, existing_exercises=exercises, exercise_counts=missing)
                if node is not None:
                    lesson.title = f"Lektion {node.order_index}: {generated.title.strip()}"
                for column, value in lesson_columns(generated).items():
                    setattr(lesson, column, value)
                session.add(lesson)
                new_exercises = generated.exercises
                done.append("rich content written")
            else:
                new_exercises = generate_missing_exercises(
                    lesson.reading_text or "", lesson.grammar_topic, lesson.level, missing, exercises, weak
                )
            add_exercises(session, lesson_id, new_exercises)
            session.commit()
            if new_exercises:
                kinds = Counter(EXERCISE_TYPE_MAP[e.exercise_type] for e in new_exercises)
                done.append("exercises added: " + ", ".join(f"{n} {kind}" for kind, n in kinds.items()))
        except AIServiceError as exc:
            session.rollback()
            log.warning("Lesson %d could not be upgraded: %s", lesson_id, exc.message)
            return []
        except Exception:  # never let an upgrade break opening the lesson
            session.rollback()
            log.exception("Lesson %d: unexpected error during the upgrade", lesson_id)
            return []
        session.expire_all()
        lesson = session.get(Lesson, lesson_id)
        if lesson is not None and not needs_upgrade(session, lesson):
            _last_upgrade_attempt.pop(lesson_id, None)
    if done:
        log.info("Lesson %d upgraded: %s", lesson_id, "; ".join(done))
    return done
