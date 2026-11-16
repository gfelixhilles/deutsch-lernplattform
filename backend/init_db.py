"""Create the database and insert mock data.

Usage (from backend/):
    .venv/bin/python init_db.py           # create tables + seed if empty
    .venv/bin/python init_db.py --reset   # delete the DB file first, then seed
"""

import sys

from sqlmodel import Session, select

from curriculum import seed_curriculum
from database import DB_PATH, STORAGE_DIR, create_db_and_tables, engine
from models import Exercise, Lesson

SAMPLE_PDF_RELATIVE = "pdfs/sample-lesson-akkusativ.pdf"


def write_sample_pdf(path) -> None:
    """Write a tiny one-page PDF so the PDF viewer has something to show.

    Hand-built PDF (no extra library needed). Byte offsets in the xref table
    are computed so that viewers open it without complaints.
    """
    lines = [
        "Lektion 1: Der Akkusativ",
        "",
        "Bestimmter Artikel im Akkusativ:",
        "  maskulin: der -> den",
        "  feminin:  die -> die",
        "  neutral:  das -> das",
        "  Plural:   die -> die",
        "",
        "Beispiel: Ich sehe den Hund.",
    ]
    text_ops = ["BT", "/F1 16 Tf", "72 760 Td", "20 TL"]
    for line in lines:
        safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        text_ops.append(f"({safe}) Tj T*")
    text_ops.append("ET")
    stream = "\n".join(text_ops).encode("latin-1")

    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]

    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref_pos = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref_pos}\n%%EOF\n"
    ).encode()

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(bytes(out))


def seed() -> None:
    with Session(engine) as session:
        if session.exec(select(Lesson)).first() is not None:
            print("Database already has lessons — skipping seed (use --reset to start over).")
            return

        lesson = Lesson(
            title="Lektion 1: Der Akkusativ",
            grammar_topic="Akkusativ – bestimmter Artikel",
            level="A2",
            pdf_file_path=SAMPLE_PDF_RELATIVE,
        )
        session.add(lesson)
        session.flush()  # assigns lesson.id without committing yet

        session.add_all(
            [
                Exercise(
                    lesson_id=lesson.id,
                    exercise_type="gap-fill",
                    question_text="Ich sehe ___ Hund. (der)",
                    correct_answer="den",
                ),
                Exercise(
                    lesson_id=lesson.id,
                    exercise_type="translation",
                    question_text="I am buying the book.",
                    correct_answer="Ich kaufe das Buch.",
                ),
            ]
        )
        session.commit()
        print(f"Seeded lesson #{lesson.id} with 2 exercises.")


if __name__ == "__main__":
    if "--reset" in sys.argv and DB_PATH.exists():
        DB_PATH.unlink()
        print(f"Deleted {DB_PATH.name}")

    create_db_and_tables()
    write_sample_pdf(STORAGE_DIR / SAMPLE_PDF_RELATIVE)
    seed()
    with Session(engine) as session:
        print(f"Added {seed_curriculum(session)} curriculum node(s).")
