"""Spaced repetition (SM-2) for vocabulary and grammar from completed lessons.

Cards are made from a lesson once it is completed with 100%:
  - one "vocabulary" card per vocabulary item (Portuguese + hint -> German with article/plural/example);
  - one "grammar" card per recall-worthy exercise (gap-fill, multiple choice, Schüttelsatz,
    translation). True/false and free-writing exercises make poor flashcards and are skipped.

Scheduling is SM-2 with four buttons (like Anki): the rating is mapped to an SM-2 quality,
which updates the ease factor with the classic formula
    EF' = EF + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02),   EF >= 1.3
and the interval grows by the ease factor. "Again" resets the card to 1 day.

All datetimes are timezone-aware UTC (SQLModel refuses naive ones).
"""

import json
import re
from datetime import datetime, timedelta, timezone
from typing import Optional

from sqlalchemy import func
from sqlmodel import Session, select

from models import (
    Attempt,
    CurriculumNode,
    Exercise,
    Lesson,
    LessonTrial,
    ReviewCard,
    ReviewCardRead,
    SrsStats,
)

AGAIN, HARD, GOOD, EASY = 1, 2, 3, 4
RATINGS = (AGAIN, HARD, GOOD, EASY)
QUALITY = {AGAIN: 2, HARD: 3, GOOD: 4, EASY: 5}  # SM-2 quality (0-5) of each button
MIN_EASE = 1.3
EASY_BONUS = 1.3
HARD_FACTOR = 1.2
# Intervals of the first successful review (the card is first shown 1 day after the lesson).
FIRST_INTERVALS = {HARD: 2, GOOD: 4, EASY: 7}
MASTERED_DAYS = 21

GRAMMAR_EXERCISE_TYPES = {"gap-fill", "multiple-choice", "scrambled", "translation"}
GAP = re.compile(r"_{2,}")


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _aware(dt: Optional[datetime]) -> Optional[datetime]:
    return dt.replace(tzinfo=timezone.utc) if dt is not None and dt.tzinfo is None else dt


# ---------------------------------------------------------------------------
# SM-2
# ---------------------------------------------------------------------------


def schedule(ease_factor: float, interval_days: int, repetitions: int, rating: int) -> tuple[float, int, int]:
    """Pure SM-2 step: returns (ease_factor, interval_days, repetitions) after `rating`."""
    if rating not in RATINGS:
        raise ValueError("rating must be 1 (Again), 2 (Hard), 3 (Good) or 4 (Easy)")
    q = QUALITY[rating]
    ease = max(MIN_EASE, ease_factor + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))

    if rating == AGAIN:
        return ease, 1, 0

    if repetitions == 0:
        interval = FIRST_INTERVALS[rating]
    else:
        # Hard < Good < Easy is guaranteed, and every success moves the card at least one day further.
        base = max(1, interval_days)
        hard = max(base + 1, round(base * HARD_FACTOR))
        good = max(hard + 1, round(base * ease))
        easy = max(good + 1, round(base * ease * EASY_BONUS))
        interval = {HARD: hard, GOOD: good, EASY: easy}[rating]
    return ease, interval, repetitions + 1


def interval_preview(card: ReviewCard) -> dict[str, int]:
    """Days until the next review for each of the four buttons."""
    return {
        str(r): schedule(card.ease_factor, card.interval_days, card.repetitions, r)[1] for r in RATINGS
    }


def process_review(db: Session, card_id: int, rating: int) -> ReviewCard:
    """Apply one rating to a card and save its new schedule. Raises LookupError / ValueError."""
    card = db.get(ReviewCard, card_id)
    if card is None:
        raise LookupError("Review card not found")
    card.ease_factor, card.interval_days, card.repetitions = schedule(
        card.ease_factor, card.interval_days, card.repetitions, rating
    )
    now = now_utc()
    card.last_reviewed_at = now
    card.next_review_at = now + timedelta(days=card.interval_days)
    db.add(card)
    db.commit()
    db.refresh(card)
    return card


# ---------------------------------------------------------------------------
# Reading the deck
# ---------------------------------------------------------------------------


def card_read(card: ReviewCard, lesson_title: str = "") -> ReviewCardRead:
    return ReviewCardRead(
        id=card.id,
        lesson_id=card.lesson_id,
        lesson_title=lesson_title,
        card_type=card.card_type,
        front_prompt=card.front_prompt,
        back_answer=card.back_answer,
        answer_key=card.answer_key,
        ease_factor=round(card.ease_factor, 2),
        interval_days=card.interval_days,
        repetitions=card.repetitions,
        next_review_at=_aware(card.next_review_at),
        interval_preview=interval_preview(card),
    )


def due_cards(db: Session, limit: Optional[int] = None, exclude_id: Optional[int] = None) -> list[ReviewCardRead]:
    """Cards due now, the longest-overdue first."""
    query = (
        select(ReviewCard, Lesson.title)
        .join(Lesson, Lesson.id == ReviewCard.lesson_id)
        .where(ReviewCard.next_review_at <= now_utc())
        .order_by(ReviewCard.next_review_at, ReviewCard.id)
    )
    if exclude_id is not None:
        query = query.where(ReviewCard.id != exclude_id)
    if limit is not None:
        query = query.limit(limit)
    return [card_read(card, title) for card, title in db.exec(query).all()]


def deck_stats(db: Session) -> SrsStats:
    now = now_utc()

    def count(*where) -> int:
        return db.exec(select(func.count()).select_from(ReviewCard).where(*where)).one()

    due = count(ReviewCard.next_review_at <= now)
    next_due = None
    if due == 0:
        next_due = _aware(db.exec(select(func.min(ReviewCard.next_review_at))).one())
    return SrsStats(
        due_count=due,
        total_cards=count(),
        mastered_count=count(ReviewCard.interval_days >= MASTERED_DAYS),
        new_count=count(ReviewCard.repetitions == 0, ReviewCard.last_reviewed_at.is_(None)),
        next_due_at=next_due,
    )


# ---------------------------------------------------------------------------
# Making cards from a lesson
# ---------------------------------------------------------------------------


def _vocabulary(lesson: Lesson) -> list[dict]:
    try:
        items = json.loads(lesson.vocabulary_json) if lesson.vocabulary_json else []
    except ValueError:
        return []
    return [v for v in items if isinstance(v, dict) and str(v.get("word", "")).strip()] if isinstance(items, list) else []


def _vocab_card(item: dict) -> Optional[dict]:
    word = str(item.get("word", "")).strip()
    translation = str(item.get("translation_pt_br") or item.get("translation") or "").strip()
    if not word or not translation:
        return None
    gender = str(item.get("article_gender", "")).strip().lower()
    article = gender if gender in ("der", "die", "das") else ""
    plural = str(item.get("plural", "")).strip()
    example = str(item.get("example_sentence") or item.get("example") or "").strip()

    headword = f"{article} {word}" if article else word
    kind = "Substantivo — escreva com o artigo (der/die/das)" if article else "Palavra"
    front = f"{translation}\n{kind} · começa com „{word[0]}…“ · {len(word)} letras"

    first_line = headword
    if article and plural:
        first_line += f" · Pl. die {plural}"
    back = first_line + (f"\n{example}" if example else "")
    return {
        "card_type": "vocabulary",
        "source_key": f"vocab:{word.lower()}",
        "front_prompt": front,
        "back_answer": back,
        "answer_key": headword,
    }


def _fill_gap(text: str, answer: str) -> str:
    return GAP.sub(answer, text, count=1)


def _strip_hint(text: str) -> str:
    """'… auf ___ Tisch. (der)' -> '… auf ___ Tisch.'"""
    return re.sub(r"\s*\([^()]*\)\s*$", "", text).strip()


def _grammar_card(ex: Exercise) -> Optional[dict]:
    question = (ex.question_text or "").strip()
    answer = (ex.correct_answer or "").strip()
    if ex.exercise_type not in GRAMMAR_EXERCISE_TYPES or not question or not answer:
        return None
    rule = (ex.explanation_pt_br or "").strip()

    if ex.exercise_type == "gap-fill" and GAP.search(question):
        front = f"Complete a lacuna:\n{question}"
        solution = _fill_gap(_strip_hint(question), answer)
    elif ex.exercise_type == "multiple-choice":
        quoted = re.search(r"['‚„\"“]([^'‘“”\"]*_{2,}[^'‘“”\"]*)['‘“”\"]", question)
        if quoted:  # "Welches Wort passt? 'Nach der Übung … ___ Garage.'" -> recall the word itself
            front = f"Complete a lacuna:\n{question}"
            solution = _fill_gap(quoted.group(1).strip(), answer)
        else:
            front = question
            if ex.options:
                front += "\nOpções: " + " · ".join(ex.options)
            solution = answer
    elif ex.exercise_type == "scrambled":
        words = question.lstrip("→ ").strip()
        front = f"Ordene a frase (verbo na posição certa):\n{words}"
        solution = answer
    elif ex.exercise_type == "translation":
        front = f"Traduza para o alemão:\n{question}"
        solution = answer
    else:  # a gap-fill without a visible gap
        front = question
        solution = answer

    back = solution + (f"\nRegra: {rule}" if rule else "")
    return {
        "card_type": "grammar",
        "source_key": f"exercise:{ex.id}",
        "front_prompt": front,
        "back_answer": back,
        "answer_key": answer,
    }


def create_cards_for_lesson(db: Session, lesson: Lesson, due_at: Optional[datetime] = None) -> int:
    """Add the lesson's vocabulary and key exercises to the deck; returns how many cards are new.

    Idempotent: a card that already exists (same lesson + source) is left alone, so its
    schedule is kept. New cards are due `due_at`, by default tomorrow.
    """
    due_at = due_at or now_utc() + timedelta(days=1)
    existing = set(db.exec(select(ReviewCard.source_key).where(ReviewCard.lesson_id == lesson.id)).all())

    candidates = [_vocab_card(v) for v in _vocabulary(lesson)]
    exercises = db.exec(select(Exercise).where(Exercise.lesson_id == lesson.id).order_by(Exercise.id)).all()
    candidates += [_grammar_card(ex) for ex in exercises]

    added = 0
    for data in candidates:
        if data is None or data["source_key"] in existing:
            continue
        existing.add(data["source_key"])
        db.add(ReviewCard(lesson_id=lesson.id, next_review_at=due_at, **data))
        added += 1
    if added:
        db.commit()
    return added


def completed_lesson_ids(db: Session) -> list[int]:
    """Lessons finished with 100% at least once (a perfect trial), or whose curriculum step is completed."""
    ids = set(
        db.exec(select(CurriculumNode.lesson_id).where(CurriculumNode.is_completed == True, CurriculumNode.lesson_id.is_not(None))).all()  # noqa: E712
    )
    exercise_ids: dict[int, set[int]] = {}
    for ex_id, lesson_id in db.exec(select(Exercise.id, Exercise.lesson_id)).all():
        exercise_ids.setdefault(lesson_id, set()).add(ex_id)
    correct: dict[int, set[int]] = {}
    rows = db.exec(
        select(Attempt.trial_id, Attempt.exercise_id).where(Attempt.trial_id.is_not(None), Attempt.is_correct == True)  # noqa: E712
    ).all()
    for trial_id, ex_id in rows:
        correct.setdefault(trial_id, set()).add(ex_id)
    for trial_id, lesson_id in db.exec(select(LessonTrial.id, LessonTrial.lesson_id)).all():
        wanted = exercise_ids.get(lesson_id)
        if wanted and wanted <= correct.get(trial_id, set()):
            ids.add(lesson_id)
    return sorted(ids)


def seed_completed_lessons(db: Session) -> int:
    """One-time backfill (safe to run on every start): cards for lessons completed before the SRS
    existed. Their cards are due right away - those lessons were learned days ago."""
    added = 0
    for lesson_id in completed_lesson_ids(db):
        lesson = db.get(Lesson, lesson_id)
        if lesson is not None and not db.exec(select(ReviewCard.id).where(ReviewCard.lesson_id == lesson_id)).first():
            added += create_cards_for_lesson(db, lesson, due_at=now_utc())
    return added
