"""Database engine and session helpers."""

from pathlib import Path
from typing import Iterator

from sqlmodel import Session, SQLModel, create_engine

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "deutsch.db"
STORAGE_DIR = BASE_DIR / "storage"  # PDFs live in storage/pdfs/

DATABASE_URL = f"sqlite:///{DB_PATH}"

# check_same_thread=False: FastAPI may use the connection from different threads.
engine = create_engine(DATABASE_URL, echo=False, connect_args={"check_same_thread": False})


def create_db_and_tables() -> None:
    # Importing models registers the tables on SQLModel.metadata.
    import models  # noqa: F401

    SQLModel.metadata.create_all(engine)
    _migrate()


def _migrate() -> None:
    """Small in-place upgrades for databases created by older versions.

    create_all() only creates *missing tables*; it never adds columns to an
    existing table. So new columns are added here, keeping all your data.
    """
    with engine.begin() as conn:
        columns = {row[1] for row in conn.exec_driver_sql("PRAGMA table_info(attempt)")}
        if "trial_id" not in columns:
            # Lesson trials (v0.2): older attempts keep trial_id = NULL.
            conn.exec_driver_sql("ALTER TABLE attempt ADD COLUMN trial_id INTEGER REFERENCES lessontrial (id)")
            conn.exec_driver_sql("CREATE INDEX IF NOT EXISTS ix_attempt_trial_id ON attempt (trial_id)")
        # One answer per exercise per trial - enforced by the database itself.
        # (Rows with trial_id NULL - old attempts - are not affected: NULLs never collide.)
        conn.exec_driver_sql(
            "CREATE UNIQUE INDEX IF NOT EXISTS ux_attempt_trial_exercise ON attempt (trial_id, exercise_id)"
        )


def get_session() -> Iterator[Session]:
    """FastAPI dependency: one DB session per request."""
    with Session(engine) as session:
        yield session
