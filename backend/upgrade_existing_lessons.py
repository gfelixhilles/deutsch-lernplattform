"""Upgrade every existing lesson to the rich format, right now.

    cd backend
    .venv/bin/python upgrade_existing_lessons.py            # upgrade what needs it
    .venv/bin/python upgrade_existing_lessons.py --dry-run  # only list what would be done

A lesson needs an upgrade when it has no PDF and (a) its rich content is missing (reading
sections / grammar diagram) or (b) it does not have all five exercise formats yet. Lessons with
a PDF are skipped: their reading material is the PDF. Existing exercises and all saved answers
are kept. The same upgrade also happens automatically when a lesson is opened in the app.

Needs GEMINI_API_KEY in backend/.env; each lesson takes up to a few minutes.
"""

import sys

from sqlmodel import Session, select

from database import create_db_and_tables, engine
from lesson_upgrade import _exercises, lacks_rich_content, missing_exercises, upgrade_lesson
from models import Lesson


def main() -> int:
    dry_run = "--dry-run" in sys.argv[1:]
    create_db_and_tables()  # also adds columns that a newer version introduced
    failed = 0
    with Session(engine) as session:
        lesson_ids = session.exec(select(Lesson.id).order_by(Lesson.id)).all()
        for lesson_id in lesson_ids:
            lesson = session.get(Lesson, lesson_id)
            label = f"#{lesson.id} {lesson.title!r}"
            if lesson.pdf_file_path:
                print(f"skip     {label}: PDF lesson")
                continue
            todo = []
            if lacks_rich_content(lesson):
                todo.append("rich content")
            missing = missing_exercises(lesson, _exercises(session, lesson.id))
            if missing:
                todo.append("exercises: " + ", ".join(f"{n} {kind}" for kind, n in missing.items()))
            if not todo:
                print(f"ok       {label}: already rich, all five exercise formats")
                continue
            print(f"upgrade  {label}: needs {'; '.join(todo)}", flush=True)
            if dry_run:
                continue
            done = upgrade_lesson(session, lesson_id, force=True)
            if done:
                print(f"  done:  {'; '.join(done)}")
            else:
                failed += 1
                print("  FAILED - the lesson was left unchanged (see the log lines above); run the script again later")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
