"""Learning-progress statistics, computed from the Attempt and LessonTrial tables.

Everything is computed in Python from the full list of attempts. For a personal
study platform (thousands of attempts at most) that is fast and keeps the logic
easy to read. If it ever gets slow, move the aggregations into SQL GROUP BYs.
"""

from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from sqlmodel import Session, SQLModel, select

from models import Attempt, Exercise, Lesson, LessonTrial

ACTIVITY_DAYS = 30  # length of the activity chart


# ---------------------------------------------------------------------------
# Response schemas
# ---------------------------------------------------------------------------


class Totals(SQLModel):
    lessons: int
    exercises: int
    attempts: int
    correct_attempts: int
    accuracy: Optional[float]  # 0..1, None when there are no attempts yet
    exercises_attempted: int
    exercises_mastered: int  # latest answer right and no open mistake
    lessons_completed: int  # status "perfect": the latest try had every exercise right
    lessons_to_retry: int  # status "needs-retry": the latest try had mistakes


class Streak(SQLModel):
    current_days: int
    longest_days: int
    active_days: int
    last_activity: Optional[datetime]


class DayActivity(SQLModel):
    date: date
    attempts: int
    correct: int


class GroupAccuracy(SQLModel):
    key: str  # e.g. "A2" or "gap-fill"
    attempts: int
    correct: int
    accuracy: Optional[float]


class TrialSummary(SQLModel):
    """The latest try ("Versuch") of a lesson."""

    id: int
    started_at: datetime
    answered: int
    correct: int
    total: int  # exercises the lesson has now
    complete: bool  # every exercise answered


class LessonProgress(SQLModel):
    id: int
    title: str
    level: str
    grammar_topic: str
    exercise_count: int
    exercises_attempted: int
    exercises_mastered: int
    attempts: int
    accuracy: Optional[float]
    last_activity: Optional[datetime]
    trials: int  # tries with at least one answer
    last_trial: Optional[TrialSummary]
    # "not-started" | "in-progress" | "needs-retry" (latest try has mistakes) | "perfect"
    status: str


class TopicMistake(SQLModel):
    """An exercise with an unresolved mistake: not yet answered correctly in a later try."""

    exercise_id: int
    lesson_id: int
    question_text: str
    user_answer: str
    correct_answer: str


class TopicLesson(SQLModel):
    id: int
    title: str
    level: str
    status: str
    last_trial: Optional[TrialSummary]


class TopicFocus(SQLModel):
    """A grammar topic that needs attention (open mistakes or a lesson to retry)."""

    topic: str
    exercises: int
    open_mistakes: int  # exercises with an unresolved mistake (see compute_stats)
    attempts: int
    correct: int
    accuracy: Optional[float]  # all-time, all answers in this topic
    lessons: list[TopicLesson]  # lessons of this topic that are not perfect yet
    mistakes: list[TopicMistake]  # up to 5 examples


class WeakExercise(SQLModel):
    exercise_id: int
    lesson_id: int
    lesson_title: str
    question_text: str
    correct_answer: str
    attempts: int
    wrong: int
    accuracy: float


class RecentAttempt(SQLModel):
    id: int
    exercise_id: int
    lesson_id: int
    lesson_title: str
    question_text: str
    user_answer: str
    correct_answer: str
    is_correct: bool
    timestamp: datetime


class Stats(SQLModel):
    totals: Totals
    streak: Streak
    activity: list[DayActivity]
    by_level: list[GroupAccuracy]
    by_type: list[GroupAccuracy]
    lessons: list[LessonProgress]
    focus_topics: list[TopicFocus]
    weak_exercises: list[WeakExercise]
    recent_attempts: list[RecentAttempt]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _ratio(correct: int, total: int) -> Optional[float]:
    return correct / total if total else None


def _as_utc(ts: datetime) -> datetime:
    # SQLite stores datetimes without timezone; we always write UTC.
    return ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)


def _lesson_status(exs: list[Exercise], last_trial: Optional[TrialSummary], answered: set[int], open_wrong: set[int]) -> str:
    if not exs:
        return "not-started"
    if last_trial is not None:
        if last_trial.answered > last_trial.correct:
            return "needs-retry"
        return "perfect" if last_trial.complete else "in-progress"
    # Lessons only practised before trials existed (when you could retry until right):
    # any wrong answer means the run was not perfect.
    if not any(e.id in answered for e in exs):
        return "not-started"
    if any(e.id in open_wrong for e in exs):
        return "needs-retry"
    return "perfect" if all(e.id in answered for e in exs) else "in-progress"


def _streaks(days: set[date], today: date) -> tuple[int, int]:
    """(current streak, longest streak) in consecutive days.

    The current streak still counts if you studied yesterday but not yet today.
    """
    longest = run = 0
    prev: Optional[date] = None
    for d in sorted(days):
        run = run + 1 if prev is not None and d - prev == timedelta(days=1) else 1
        longest = max(longest, run)
        prev = d

    current = 0
    cursor = today if today in days else today - timedelta(days=1)
    while cursor in days:
        current += 1
        cursor -= timedelta(days=1)
    return current, longest


# ---------------------------------------------------------------------------
# Main computation
# ---------------------------------------------------------------------------


def compute_stats(session: Session, tz_offset_minutes: int = 0) -> Stats:
    """Build the dashboard data.

    tz_offset_minutes: the browser's offset from UTC (JS getTimezoneOffset() * -1),
    so "today" and daily buckets follow the learner's local calendar.
    """
    local_tz = timezone(timedelta(minutes=tz_offset_minutes))

    lessons = session.exec(select(Lesson)).all()
    exercises = session.exec(select(Exercise)).all()
    attempts = sorted(
        session.exec(select(Attempt)).all(), key=lambda a: _as_utc(a.timestamp)
    )

    lesson_by_id = {lesson.id: lesson for lesson in lessons}
    exercise_by_id = {ex.id: ex for ex in exercises}

    # Per-exercise aggregates. Attempts are in chronological order, so the
    # last one we see per exercise is the latest.
    ex_attempts: dict[int, int] = defaultdict(int)
    ex_correct: dict[int, int] = defaultdict(int)
    ex_latest_correct: dict[int, bool] = {}
    # "Open mistake" per exercise: the latest answer given in a trial was wrong, or -
    # for exercises never answered in a trial - any older answer was wrong.
    ex_trial_last: dict[int, Attempt] = {}
    ex_legacy_wrong: dict[int, Attempt] = {}
    ex_last_ts: dict[int, datetime] = {}

    by_level: dict[str, list[int]] = defaultdict(lambda: [0, 0])  # [attempts, correct]
    by_type: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    per_day: dict[date, list[int]] = defaultdict(lambda: [0, 0])

    for a in attempts:
        ex = exercise_by_id.get(a.exercise_id)
        if ex is None:
            continue
        ts = _as_utc(a.timestamp)
        ex_attempts[ex.id] += 1
        ex_correct[ex.id] += int(a.is_correct)
        ex_latest_correct[ex.id] = a.is_correct
        if a.trial_id is not None:
            ex_trial_last[ex.id] = a
        elif not a.is_correct:
            ex_legacy_wrong[ex.id] = a
        ex_last_ts[ex.id] = ts

        level = lesson_by_id[ex.lesson_id].level
        for bucket in (by_level[level], by_type[ex.exercise_type]):
            bucket[0] += 1
            bucket[1] += int(a.is_correct)

        day = per_day[ts.astimezone(local_tz).date()]
        day[0] += 1
        day[1] += int(a.is_correct)

    open_wrong: dict[int, Attempt] = {
        ex_id: a for ex_id, a in ex_legacy_wrong.items() if ex_id not in ex_trial_last
    }
    open_wrong.update({ex_id: a for ex_id, a in ex_trial_last.items() if not a.is_correct})
    # Mastered = latest answer right AND no open mistake.
    mastered_ids = {ex_id for ex_id, ok in ex_latest_correct.items() if ok and ex_id not in open_wrong}

    # Per-lesson progress
    exercises_by_lesson: dict[int, list[Exercise]] = defaultdict(list)
    for ex in exercises:
        exercises_by_lesson[ex.lesson_id].append(ex)

    # Tries: answers grouped by trial; the latest try WITH answers counts per lesson.
    trial_answers: dict[int, list[Attempt]] = defaultdict(list)
    for a in attempts:
        if a.trial_id is not None and a.exercise_id in exercise_by_id:
            trial_answers[a.trial_id].append(a)
    trials_by_lesson: dict[int, list[LessonTrial]] = defaultdict(list)
    for t in session.exec(select(LessonTrial).order_by(LessonTrial.id)).all():
        if trial_answers.get(t.id):
            trials_by_lesson[t.lesson_id].append(t)

    lesson_rows: list[LessonProgress] = []
    for lesson in sorted(lessons, key=lambda l: (l.level, l.id)):
        exs = exercises_by_lesson[lesson.id]
        n_attempts = sum(ex_attempts[e.id] for e in exs)
        n_correct = sum(ex_correct[e.id] for e in exs)
        n_mastered = sum(1 for e in exs if e.id in mastered_ids)
        last = max((ex_last_ts[e.id] for e in exs if e.id in ex_last_ts), default=None)

        last_trial = None
        if trials_by_lesson[lesson.id]:
            t = trials_by_lesson[lesson.id][-1]
            answers = trial_answers[t.id]
            answered = len({a.exercise_id for a in answers})
            last_trial = TrialSummary(
                id=t.id,
                started_at=_as_utc(t.started_at),
                answered=answered,
                correct=sum(1 for a in answers if a.is_correct),
                total=len(exs),
                complete=answered >= len(exs),
            )
        lesson_rows.append(
            LessonProgress(
                id=lesson.id,
                title=lesson.title,
                level=lesson.level,
                grammar_topic=lesson.grammar_topic,
                exercise_count=len(exs),
                exercises_attempted=sum(1 for e in exs if ex_attempts[e.id]),
                exercises_mastered=n_mastered,
                attempts=n_attempts,
                accuracy=_ratio(n_correct, n_attempts),
                last_activity=last,
                trials=len(trials_by_lesson[lesson.id]),
                last_trial=last_trial,
                status=_lesson_status(exs, last_trial, set(ex_attempts), set(open_wrong)),
            )
        )
    lessons_completed = sum(1 for r in lesson_rows if r.status == "perfect")

    # Topics to improve: group lessons by grammar topic (case-insensitive).
    topic_name: dict[str, str] = {}
    topic_rows: dict[str, list[LessonProgress]] = defaultdict(list)
    for row in lesson_rows:
        key = row.grammar_topic.strip().casefold()
        topic_name.setdefault(key, row.grammar_topic.strip())
        topic_rows[key].append(row)

    focus: list[TopicFocus] = []
    for key, rows in topic_rows.items():
        exs = [e for r in rows for e in exercises_by_lesson[r.id]]
        wrong_now = [e for e in exs if e.id in open_wrong]
        to_retry = [r for r in rows if r.status == "needs-retry"]
        if not wrong_now and not to_retry:
            continue
        n = sum(ex_attempts[e.id] for e in exs)
        c = sum(ex_correct[e.id] for e in exs)
        wrong_now.sort(key=lambda e: _as_utc(open_wrong[e.id].timestamp), reverse=True)
        focus.append(
            TopicFocus(
                topic=topic_name[key],
                exercises=len(exs),
                open_mistakes=len(wrong_now),
                attempts=n,
                correct=c,
                accuracy=_ratio(c, n),
                lessons=[
                    TopicLesson(id=r.id, title=r.title, level=r.level, status=r.status, last_trial=r.last_trial)
                    for r in rows
                    if r.status != "perfect"
                ],
                mistakes=[
                    TopicMistake(
                        exercise_id=e.id,
                        lesson_id=e.lesson_id,
                        question_text=e.question_text,
                        user_answer=open_wrong[e.id].user_answer,
                        correct_answer=e.correct_answer,
                    )
                    for e in wrong_now[:5]
                ],
            )
        )
    focus.sort(key=lambda f: (-f.open_mistakes, f.accuracy if f.accuracy is not None else 1.0))

    # Exercises you struggle with: at least one wrong answer, worst accuracy first.
    weak = []
    for ex_id, n in ex_attempts.items():
        wrong = n - ex_correct[ex_id]
        if wrong == 0:
            continue
        ex = exercise_by_id[ex_id]
        weak.append(
            WeakExercise(
                exercise_id=ex_id,
                lesson_id=ex.lesson_id,
                lesson_title=lesson_by_id[ex.lesson_id].title,
                question_text=ex.question_text,
                correct_answer=ex.correct_answer,
                attempts=n,
                wrong=wrong,
                accuracy=ex_correct[ex_id] / n,
            )
        )
    weak.sort(key=lambda w: (w.accuracy, -w.wrong))

    recent = []
    for a in reversed(attempts[-10:]):
        ex = exercise_by_id.get(a.exercise_id)
        if ex is None:
            continue
        recent.append(
            RecentAttempt(
                id=a.id,
                exercise_id=ex.id,
                lesson_id=ex.lesson_id,
                lesson_title=lesson_by_id[ex.lesson_id].title,
                question_text=ex.question_text,
                user_answer=a.user_answer,
                correct_answer=ex.correct_answer,
                is_correct=a.is_correct,
                timestamp=_as_utc(a.timestamp),
            )
        )

    # Activity for the last ACTIVITY_DAYS days, including days with zero attempts.
    today = datetime.now(local_tz).date()
    activity = []
    for i in range(ACTIVITY_DAYS - 1, -1, -1):
        d = today - timedelta(days=i)
        n, c = per_day.get(d, (0, 0))
        activity.append(DayActivity(date=d, attempts=n, correct=c))

    current, longest = _streaks(set(per_day), today)
    total_correct = sum(1 for a in attempts if a.is_correct)

    def groups(src: dict[str, list[int]]) -> list[GroupAccuracy]:
        return [
            GroupAccuracy(key=k, attempts=n, correct=c, accuracy=_ratio(c, n))
            for k, (n, c) in sorted(src.items())
        ]

    return Stats(
        totals=Totals(
            lessons=len(lessons),
            exercises=len(exercises),
            attempts=len(attempts),
            correct_attempts=total_correct,
            accuracy=_ratio(total_correct, len(attempts)),
            exercises_attempted=len(ex_attempts),
            exercises_mastered=len(mastered_ids),
            lessons_completed=lessons_completed,
            lessons_to_retry=sum(1 for r in lesson_rows if r.status == "needs-retry"),
        ),
        streak=Streak(
            current_days=current,
            longest_days=longest,
            active_days=len(per_day),
            last_activity=_as_utc(attempts[-1].timestamp) if attempts else None,
        ),
        activity=activity,
        by_level=groups(by_level),
        by_type=groups(by_type),
        lessons=lesson_rows,
        focus_topics=focus,
        weak_exercises=weak[:5],
        recent_attempts=recent,
    )
