# Deutsch Lernplattform — Project Documentation

This document explains how the project is organised, how the pieces talk to each other, and what every file (and the important lines inside it) does.

---

## 1. The big picture

```
 ┌──────────────────────────┐        HTTP / JSON         ┌──────────────────────────┐
 │  Browser (React app)     │  ───────────────────────▶  │  FastAPI backend         │
 │  http://localhost:5173   │  ◀───────────────────────  │  http://localhost:8000   │
 │                          │                            │                          │
 │  ProgressDashboard       │   GET  /api/stats          │  main.py   (routes)      │
 │  LessonList              │   GET  /api/lessons        │  stats.py  (statistics)  │
 │  LessonView ─ PDF + ex.  │   GET  /api/lessons/{id}   │  models.py (tables)      │
 │  ExerciseCard ─ answer   │   POST /api/attempts       │  database.py (engine)    │
 │  UploadLesson            │   POST /api/lessons        │  local_generator.py     │    (free, offline)
 │                          │   POST …/generate/local    │  generator.py ──────────┼──▶ Claude API
 │                          │   POST …/generate/ai       │        │                 │    (only on click)
 │                          │   GET  /files/pdfs/x.pdf   │        │                 │
 └──────────────────────────┘                            │        ▼                 │
                                                         │  deutsch.db (SQLite)     │
                                                         │  storage/pdfs/*.pdf      │
                                                         └──────────────────────────┘
```

- The **frontend** is a single-page app. It never touches the database; it only calls the backend's HTTP API.
- The **backend** owns the data: it reads/writes the SQLite file `deutsch.db` and serves PDF files from `backend/storage/`.
- Because the two run on different ports (5173 vs 8000), the browser treats them as different *origins*. The backend therefore enables **CORS** so the browser allows the frontend to call it.

### Typical flow: answering an exercise

1. You open the Dashboard → React calls `GET /api/lessons` → shows the list.
2. You click a lesson → React navigates to `/lessons/1` and calls `GET /api/lessons/1` → receives the lesson + its exercises (**without** the correct answers, so you can't peek in the browser's dev tools).
3. The left pane loads the PDF in an `<iframe>` from `http://localhost:8000/files/pdfs/...`.
4. React also calls `GET /api/lessons/1/trials/latest` → your latest **try** ("Durchgang") of the lesson with the answers already given, so a page reload doesn't give you a free second answer.
5. You type an answer and press **Prüfen**. If there is no try yet, React first starts one (`POST /api/lessons/1/trials`), then sends `POST /api/attempts` with `{trial_id, exercise_id, user_answer}`.
6. The backend compares your answer to the stored `correct_answer` (ignoring case and extra spaces), saves an `Attempt` row, and returns the result *including* the correct answer. A **second** answer to the same exercise in the same try is refused (409).
7. The card turns green ("Richtig!") or red (shows the right answer) and is **locked**. When every exercise is answered you see your score and a **Lektion wiederholen** button, which starts a new try.

**One answer per exercise per try.** You can repeat a lesson as often as you like, but each answer counts once and every one, right or wrong, is stored. The **Übersicht** page (`/`) calls `GET /api/stats`, which turns the `attempt` table into progress statistics (accuracy, streak, activity per day, weak spots…).

### Typical flow: uploading a lesson

1. On **Hochladen** (`/upload`) you drop a PDF. The page immediately sends it to `POST /api/lessons/generate/local`: the backend extracts the text and builds gap-fill exercises **with simple rules — free, offline, no AI**. They fill the form with an **Auto** badge, together with the detected title, topic and level. Nothing is saved yet.
   - If you want better or more varied exercises (including translations), click **Mit Claude verbessern**: `POST /api/lessons/generate/ai` sends the PDF to **Claude Haiku**, and its exercises (badge **KI**) replace the Auto ones. This is the only step that uses API tokens.
   - You review and edit everything, or type exercises yourself.
2. React packs everything into a `FormData` (multipart form) and sends `POST /api/lessons`.
3. The backend validates the fields, checks the file really is a PDF, saves it as `backend/storage/pdfs/<random>-<name>.pdf`, and inserts the lesson + exercises in one transaction.
4. React navigates straight to the new lesson page.

---

## 2. Folder structure

```
deutsche_plataform/
├── README.md                  Quick-start instructions
├── .gitignore                 Files git should ignore (venv, node_modules, db…)
├── docs/
│   └── DOCUMENTATION.md       This file
├── backend/
│   ├── .venv/                 Python virtual environment (not committed)
│   ├── requirements.txt       Exact Python package versions
│   ├── database.py            DB engine, paths, session helper
│   ├── models.py              Table definitions + API schemas
│   ├── main.py                FastAPI app: CORS, routes, upload, static files
│   ├── stats.py               Progress statistics for the dashboard
│   ├── local_generator.py     Free rule-based exercises from the PDF text (no AI)
│   ├── generator.py           On demand: sends a PDF to Claude, gets exercises back
│   ├── ai_service.py          Gemini: exercises for a saved lesson + free-text correction
│   ├── .env                   Your API keys (GEMINI_API_KEY, optional ANTHROPIC_API_KEY) - git-ignored
│   ├── .env.example           Template for your API key (.env itself is git-ignored)
│   ├── init_db.py             Creates tables and inserts mock data
│   ├── deutsch.db             The SQLite database (generated)
│   └── storage/pdfs/          Lesson PDFs (served at /files/pdfs/…)
└── frontend/
    ├── index.html             HTML shell; React mounts into <div id="root">
    ├── package.json           npm dependencies and scripts
    ├── vite.config.ts         Vite (dev server / bundler) config
    ├── tailwind.config.js     Tailwind: files to scan + German flag colours
    ├── postcss.config.js      Runs Tailwind + Autoprefixer on CSS
    ├── tsconfig*.json         TypeScript compiler settings
    └── src/
        ├── main.tsx           Entry point: renders <App/> inside a router
        ├── App.tsx            Black header, navigation, URL routes
        ├── index.css          Tailwind directives + reusable classes (buttons, cards…)
        ├── api.ts             All HTTP calls (axios)
        ├── types.ts           TypeScript types matching the API responses
        ├── constants.ts       Levels, exercise types and their labels
        ├── format.ts          Number/date formatting helpers (German locale)
        └── components/
            ├── ProgressDashboard.tsx  "Übersicht": all learning statistics
            ├── LessonList.tsx         "Lektionen": list of lessons
            ├── LessonView.tsx         Split screen: PDF | exercises
            ├── ExerciseCard.tsx       One exercise: input (or Wahr/Falsch buttons), submit, feedback
            ├── FreeTextExercise.tsx   Free writing corrected by Gemini (score, diff, pt-BR feedback)
            ├── UploadLesson.tsx       "Hochladen": form to create a lesson
            └── charts/
                ├── ActivityChart.tsx  Column chart: answers per day
                └── MeterBar.tsx       Horizontal percentage bar
```

This is a **monorepo**: one repository containing both apps, each with its own dependency system (`pip` for the backend, `npm` for the frontend).

---

## 3. Running the project

### Backend
```bash
cd backend
source .venv/bin/activate
python init_db.py
uvicorn main:app --reload --port 8000
```
- `source .venv/bin/activate` makes `python`/`pip`/`uvicorn` refer to the project's isolated environment instead of the system Python. (Without activating, you can call `.venv/bin/python` directly.)
- `uvicorn main:app` means "in the module `main.py`, run the object called `app`". `--reload` restarts the server whenever you save a `.py` file.
- Re-creating the venv on another machine: `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`.

### Frontend
```bash
cd frontend
npm install
npm run dev
```

| npm script        | What it does                                                        |
|-------------------|---------------------------------------------------------------------|
| `npm run dev`     | Starts the Vite dev server with hot reload on port 5173             |
| `npm run build`   | Type-checks with `tsc` and produces an optimised bundle in `dist/`  |
| `npm run preview` | Serves the `dist/` build locally                                    |
| `npm run lint`    | Runs `oxlint` (fast linter) over the source                         |

### Useful URLs
- App: http://localhost:5173
- Interactive API docs (try endpoints in the browser): http://localhost:8000/docs
- Health check: http://localhost:8000/api/health

---

## 4. Backend in detail

### 4.1 `database.py` — connection to SQLite

```python
BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "deutsch.db"
STORAGE_DIR = BASE_DIR / "storage"
```
Paths are computed relative to the file itself, so the backend works no matter which directory you start it from.

```python
engine = create_engine(DATABASE_URL, echo=False, connect_args={"check_same_thread": False})
```
- The **engine** is SQLAlchemy's object that knows how to open connections to the database. There is one for the whole app.
- `echo=True` would print every SQL statement — handy for debugging.
- `check_same_thread=False`: SQLite by default refuses to use a connection from a thread other than the one that created it. FastAPI runs normal (`def`) endpoints in a thread pool, so this check must be disabled.

```python
def create_db_and_tables():
    import models
    SQLModel.metadata.create_all(engine)
```
Every class declared with `table=True` registers itself in `SQLModel.metadata`. `create_all` issues `CREATE TABLE` for any table that doesn't exist yet. It **does not** alter existing tables, which is why `_migrate()` runs right after it:

```python
def _migrate():
    # adds attempt.trial_id to databases created before lesson trials existed
    # + a UNIQUE index on (trial_id, exercise_id): one answer per exercise per try
```
It reads the existing columns with `PRAGMA table_info(attempt)` and only runs `ALTER TABLE … ADD COLUMN` when the column is missing, so it is safe to run on every start and **keeps all your data**. Old answers simply get `trial_id = NULL`. The unique index makes the database itself refuse a second answer, even if two requests arrive at the same moment (SQLite never treats two NULLs as equal, so old answers aren't affected).

```python
def get_session():
    with Session(engine) as session:
        yield session
```
A **dependency** for FastAPI. Each request gets its own `Session` (a unit of work with the database); the `with` block guarantees it is closed when the request finishes.

### 4.2 `models.py` — tables and schemas

SQLModel lets a single class be both a database table (via SQLAlchemy) and a data-validation model (via Pydantic).

#### Tables (`table=True`)

**`Lesson`**
| Column          | Type         | Notes                                          |
|-----------------|--------------|------------------------------------------------|
| `id`            | int, PK      | `Optional[int] = None` → SQLite assigns it      |
| `title`         | str          |                                                |
| `grammar_topic` | str          |                                                |
| `level`         | str, indexed | "A1", "A2", "B1"…                              |
| `pdf_file_path` | str or null  | Relative to `backend/storage/`, e.g. `pdfs/x.pdf` |

**`Exercise`**
| Column           | Type                        | Notes                         |
|------------------|-----------------------------|-------------------------------|
| `id`             | int, PK                     |                               |
| `lesson_id`      | int, FK → `lesson.id`       | Which lesson it belongs to    |
| `exercise_type`  | str                         | `"gap-fill"`, `"translation"` or `"true-false"` (answer `wahr`/`falsch`) |
| `question_text`  | str                         | Use `___` to mark a gap       |
| `correct_answer` | str                         |                               |

**`Attempt`**
| Column        | Type                     | Notes                                  |
|---------------|--------------------------|----------------------------------------|
| `id`          | int, PK                  |                                        |
| `exercise_id` | int, FK → `exercise.id`  |                                        |
| `user_answer` | str                      | Stored exactly as typed                 |
| `is_correct`  | bool                     | Computed by the backend                 |
| `timestamp`   | datetime (UTC)           | Filled automatically by `utc_now()`     |
| `trial_id`    | int or null, FK → `lessontrial.id` | The try this answer belongs to; `NULL` for answers from before tries existed |

**`LessonTrial`**: one try ("Durchgang") of a lesson
| Column       | Type                  | Notes |
|--------------|-----------------------|-------|
| `id`         | int, PK               |       |
| `lesson_id`  | int, FK → `lesson.id` |       |
| `started_at` | datetime (UTC)        |       |

A try is **complete** when every exercise the lesson has *now* has an answer in it. This is computed, not stored, so if Gemini adds exercises later the try becomes incomplete again and the new ones can still be answered in it.

Relationships:
```
Lesson 1 ──< many Exercise 1 ──< many Attempt >── 0..1 LessonTrial >── 1 Lesson
```
`Relationship(back_populates=...)` adds Python-side navigation (`lesson.exercises`, `exercise.lesson`, `exercise.attempts`). These are **not** columns; they are loaded on demand by SQLAlchemy using the foreign keys.

`Field(index=True)` creates a database index, making lookups like "all exercises of lesson 3" fast.

#### API schemas (no `table=True`)

These define the *shape of JSON* going in and out. Keeping them separate from the tables lets us control exactly what the client sees.

| Schema                | Used for                                | Why it exists                                         |
|-----------------------|-----------------------------------------|-------------------------------------------------------|
| `LessonRead`          | Items in `GET /api/lessons`             | Plain lesson fields                                    |
| `ExerciseRead`        | Exercises inside a lesson               | **Omits `correct_answer`** so answers aren't leaked    |
| `LessonWithExercises` | `GET /api/lessons/{id}`                 | Lesson + list of `ExerciseRead`                        |
| `ExerciseCreate`      | Each exercise inside a lesson upload    | `exercise_type`, `question_text`, `correct_answer` |
| `AttemptCreate`       | Body of `POST /api/attempts`            | `trial_id` + `exercise_id` + `user_answer` (all required) |
| `AttemptResult`       | Response of `POST /api/attempts`        | The saved attempt + the correct answer (revealed after answering) |
| `TrialRead`           | Lesson try endpoints                    | `id`, `lesson_id`, `started_at`, `exercise_count`, `answers: AttemptResult[]` |

### 4.3 `main.py` — the API

#### Startup (`lifespan`)
```python
@asynccontextmanager
async def lifespan(app):
    create_db_and_tables()
    (STORAGE_DIR / "pdfs").mkdir(parents=True, exist_ok=True)
    yield
```
Code before `yield` runs once when the server starts; code after it would run on shutdown. This guarantees tables exist even if you forgot `init_db.py` (the DB would just be empty).

#### CORS
```python
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"], allow_headers=["*"], allow_credentials=True,
)
```
Browsers block JavaScript from reading responses from a different origin unless the server says it's OK via `Access-Control-Allow-Origin` headers. This middleware adds those headers for the Vite dev server only. If you ever open the frontend from another address/port, add it to `allow_origins`.

#### Static files (PDFs)
```python
app.mount("/files", StaticFiles(directory=STORAGE_DIR), name="files")
```
Any file in `backend/storage/` is downloadable at `/files/<path>`. So a lesson with `pdf_file_path = "pdfs/akk.pdf"` is served at `http://localhost:8000/files/pdfs/akk.pdf`. **To add your own PDFs:** copy them into `backend/storage/pdfs/` and set `pdf_file_path` accordingly.

#### Answer checking
```python
def normalize(text):
    return re.sub(r"\s+", " ", text).strip().casefold()
```
- `strip()` removes leading/trailing spaces.
- `re.sub(r"\s+", " ", …)` collapses multiple spaces/tabs into one, so `"ich  kaufe"` == `"ich kaufe"`.
- `casefold()` is a stronger `lower()` that also handles German `ß` correctly (`"STRASSE".casefold() == "straße".casefold()` → both become `"strasse"`).
- Punctuation **is** still significant: `"Ich kaufe das Buch"` without the final period counts as wrong. (Easy to relax later if you prefer.)

#### Endpoints

| Method | Path                    | Request body                          | Response                 | Errors |
|--------|-------------------------|---------------------------------------|--------------------------|--------|
| GET    | `/api/health`           | —                                     | `{"status": "ok"}`       | — |
| GET    | `/api/lessons`          | —                                     | `LessonRead[]` sorted by level, then id | — |
| GET    | `/api/lessons/{id}`     | —                                     | `LessonWithExercises`    | 404 if lesson doesn't exist |
| POST   | `/api/attempts`         | `{"exercise_id": 1, "user_answer": "den"}` | `AttemptResult` (201 Created) | 404 if exercise doesn't exist; 422 if body is malformed |
| POST   | `/api/lessons`          | multipart form (see below)            | `LessonWithExercises` (201) | 422 bad level / exercise / not a PDF; 413 PDF > 50 MB |
| POST   | `/api/lessons/generate/local` | multipart: `pdf`, `count` (3–20, default 10) | `GeneratedLesson` — **not saved**, free | 422 not a PDF / no text (scanned) / no usable sentences; 413 too big |
| POST   | `/api/lessons/generate/ai` | multipart: `pdf`, `count` (3–20), `level` (optional) | `GeneratedLesson` — **not saved**, uses API tokens | 422 not a PDF; 413 too big; 503 no/invalid API key or rate limit; 502 Claude unreachable |
| POST   | `/api/lessons/{id}/generate-exercises` | JSON `{"count": 5, "level": "B1"}` (both optional) | `LessonWithExercises` — new exercises are **saved** | 404 lesson; 422 no PDF / no text / bad level; 503 no or invalid Gemini key, quota; 502 Gemini unreachable |
| POST   | `/api/exercises/correct-free-text` | JSON `{"text": "..."}` (1–5000 chars) | `{corrected_text, score, feedback_pt_br}` — nothing stored | same Gemini errors |
| GET    | `/api/stats?tz_offset_minutes=60` | —                           | `Stats` (see §4.5)       | — |

#### Uploading a lesson: `POST /api/lessons`

A file can't travel inside JSON, so this endpoint takes a **multipart form** (the same format a classic HTML `<form enctype="multipart/form-data">` sends). FastAPI reads it with `Form(...)` and `File(...)` parameters, which requires the `python-multipart` package.

| Form field      | Required | Content |
|-----------------|----------|---------|
| `title`         | yes      | 1–200 characters |
| `grammar_topic` | yes      | 1–200 characters |
| `level`         | yes      | `A1`…`C2` (lower case is accepted and upper-cased) |
| `exercises`     | no       | A **JSON string**: `[{"exercise_type":"gap-fill","question_text":"…","correct_answer":"…"}]` |
| `pdf`           | no       | The PDF file |

What the function does, in order:
1. **Validates the level** against the `LEVELS` set.
2. **Parses `exercises`** with `TypeAdapter(list[ExerciseCreate]).validate_json(...)` — Pydantic turns the JSON string into a list of typed objects and rejects anything malformed. Each exercise must have a known type and non-empty question/answer.
3. **Checks the PDF.** It reads at most 50 MB + 1 byte (so a huge upload can't fill memory), rejects bigger files with 413, and checks the file starts with `%PDF` — the "magic bytes" every real PDF begins with. The file *name* or browser-sent type alone can't be trusted.
4. **Saves the file** under a new name from `_safe_pdf_name`: 8 random hex characters + a cleaned version of the original name (only letters, digits, `-`, `_`). This avoids overwriting files with the same name and blocks tricks like `../../evil.pdf`.
5. **Inserts** the lesson, `flush()`es to get its id, inserts the exercises, and commits everything at once.
6. Returns the lesson in the same shape as `GET /api/lessons/{id}` (answers hidden).

Try it with curl:
```bash
curl -X POST localhost:8000/api/lessons \
  -F title="Lektion 2: Dativ" -F grammar_topic="Dativ" -F level=A2 \
  -F 'exercises=[{"exercise_type":"gap-fill","question_text":"Ich fahre mit ___ Bus.","correct_answer":"dem"}]' \
  -F pdf=@/path/to/dativ.pdf
```

Notes on the code:
- `session: Session = Depends(get_session)` — FastAPI calls `get_session()` for each request and passes the session in.
- `response_model=...` — FastAPI filters/validates the return value through that schema. That is how `correct_answer` gets stripped from `GET /api/lessons/{id}`: the `Exercise` table objects are converted to `ExerciseRead`, which has no such field.
- `selectinload(Lesson.exercises)` — loads the lesson and its exercises in two efficient queries instead of one query per exercise.
- In `create_attempt`: `session.add` → `session.commit` (writes to disk) → `session.refresh` (reloads to get the generated `id` and `timestamp`).

#### Lesson tries and answers
| Method & path | What it does |
|---|---|
| `POST /api/lessons/{id}/trials` | Starts a new try (201) and returns it with an empty `answers` list |
| `GET /api/lessons/{id}/trials/latest` | Your most recent try with its answers, or `null` |
| `POST /api/attempts` | Saves ONE answer: `{trial_id, exercise_id, user_answer}` |

`create_attempt` checks, in order: exercise exists (404), try exists (404), the exercise belongs to the try's lesson (422), the answer isn't empty (422), and the exercise **hasn't been answered in this try yet** (409 *"You already answered this exercise in this try…"*). If two identical requests race past that check, the unique index rejects the second on `commit()`. That `IntegrityError` is caught and also turned into a 409.

Example with curl:
```bash
curl localhost:8000/api/lessons/1
curl -X POST localhost:8000/api/lessons/1/trials          # → {"id": 7, ...}
curl -X POST localhost:8000/api/attempts \
     -H 'Content-Type: application/json' \
     -d '{"trial_id": 7, "exercise_id": 1, "user_answer": "den"}'
```

### 4.4 `init_db.py` — seed script

```bash
python init_db.py          # creates tables; inserts mock data only if there are no lessons
python init_db.py --reset  # deletes deutsch.db first, then recreates everything
```
What it does:
1. Optionally deletes the DB file (`--reset`).
2. Creates the tables.
3. Writes a tiny sample PDF to `storage/pdfs/sample-lesson-akkusativ.pdf` (built byte-by-byte, so no extra library is needed) so the PDF viewer shows something right away.
4. Inserts one lesson — *"Lektion 1: Der Akkusativ"* (A2) — and two exercises:
   - gap-fill: `Ich sehe ___ Hund. (der)` → `den`
   - translation: `I am buying the book.` → `Ich kaufe das Buch.`

`session.flush()` sends the lesson INSERT to the database without committing, which gives `lesson.id` a value so the exercises can reference it; the single `commit()` at the end saves all three rows together.

### 4.5 `stats.py` — progress statistics

`compute_stats(session, tz_offset_minutes)` loads all lessons, exercises and attempts, walks through the attempts **in chronological order**, and builds everything the dashboard shows. Doing this in Python (instead of many SQL queries) keeps it readable; for one learner with thousands of attempts it takes milliseconds.

**Time zones.** Timestamps are stored in UTC. To decide which *day* an attempt belongs to (for the chart and the streak), the browser sends its offset from UTC (`tz_offset_minutes`, e.g. `60` for Berlin in winter). Without this, an answer at 00:30 in Berlin would count for the previous day.

What the response (`Stats`) contains and how each value is defined:

| Field | Meaning |
|-------|---------|
| `totals.accuracy` | correct attempts ÷ all attempts (0–1; `null` if none yet) |
| `totals.exercises_attempted` | exercises you answered at least once |
| `totals.exercises_mastered` | exercises whose **most recent** answer was correct **and** have no open mistake (see below) |
| `totals.lessons_completed` | lessons with status `perfect` |
| `totals.lessons_to_retry` | lessons with status `needs-retry` |
| `streak.current_days` | consecutive days with ≥1 answer, ending today — or yesterday, so the streak isn't "broken" before you've studied today |
| `streak.longest_days` | your record streak |
| `streak.active_days` | number of distinct days you studied |
| `activity` | last 30 days, one entry per day (zeros included) with attempts and correct answers |
| `by_level`, `by_type` | accuracy grouped by lesson level and by exercise type |
| `lessons` | per lesson: exercise count, attempted, mastered, attempts, accuracy, last activity, number of `trials`, `last_trial` (answered / correct / total / complete) and `status` |
| `focus_topics` | **"Das solltest du verbessern"**: grammar topics with open mistakes, the lessons of that topic that aren't perfect, and up to 5 example mistakes (your answer + the right one); most open mistakes first |
| `weak_exercises` | up to 5 exercises with ≥1 wrong answer, lowest accuracy first |
| `recent_attempts` | your last 10 answers, newest first |

**Open mistake.** An exercise has an open mistake if its latest answer *given in a try* was wrong. For exercises never answered in a try (answers from before tries existed, when you could retry until right), **any** wrong answer counts. Answering the exercise correctly in a new try resolves it.

**Lesson status** (`_lesson_status`), using the latest try *with at least one answer*:
| Status | Meaning |
|---|---|
| `needs-retry` | that try has at least one wrong answer |
| `perfect` | that try is complete and every answer was right |
| `in-progress` | that try has only right answers so far but isn't complete |
| `not-started` | never answered |
Lessons with only old (pre-try) answers: `needs-retry` if any exercise has an open mistake, `perfect` if all exercises were answered without one.

**Topics** are grouped by the lesson's `grammar_topic` (ignoring upper/lower case). So name related lessons with the same topic, e.g. "Akkusativ", if you want them grouped together.

Helper functions:
- `_as_utc` — SQLite forgets the time zone when storing a datetime; this re-attaches UTC so the frontend receives `…Z` timestamps and converts them to local time correctly. (`main.py` does the same in `create_attempt`.)
- `_streaks` — sorts the set of study days, counts the longest run of consecutive days, then walks backwards from today/yesterday for the current streak.
- `_ratio` — division that returns `None` instead of crashing on zero.

### 4.6 `generator.py` — exercises from a PDF with Claude (on demand)

Runs **only** when you click *Mit Claude verbessern*. Everything else on the site works without an API key.

**Setup (once, only if you want the Claude button):**
```bash
cd backend
cp .env.example .env      # then open .env and paste your key after ANTHROPIC_API_KEY=
```
Create a key at https://console.anthropic.com/settings/keys. Restart the backend afterwards. `.env` is listed in `.gitignore`, so the key never ends up in git. Each click is a paid API call; with the default model **Claude Haiku 5.5** ($0.10 / $0.50 per million input/output tokens) a typical lesson PDF costs well under one cent.

**How it works:**
1. `load_dotenv(...)` copies the values from `backend/.env` into the environment when the module loads; `anthropic.Anthropic()` then picks up `ANTHROPIC_API_KEY` automatically.
2. The PDF is base64-encoded and sent as a **`document` content block**. Claude reads PDFs natively (text, tables, and images of pages), so we don't need a PDF library and scanned PDFs work too. Limit: 24 MB of PDF (the API accepts 32 MB per request, and base64 adds ~33 %).
3. **`SYSTEM_PROMPT`** describes the job — and, importantly, *how our answer checking works*: answers are compared exactly (ignoring case and spaces), so Claude is told to write exercises with exactly one correct answer, put the gap as `___` with a hint in parentheses, and keep translations short and unambiguous.
4. **Structured outputs** (`output_config.format` with `OUTPUT_SCHEMA`) force the reply to be JSON with exactly `title`, `grammar_topic`, `level` (A1–C2) and a list of exercises with valid types. The reply is then validated again with the Pydantic models `GeneratedLesson` / `GeneratedExercise`.
5. Settings: model `claude-haiku-5-5` — the cheapest Claude model (override with `CLAUDE_MODEL` in `.env`, e.g. `claude-opus-5-5` for the best quality at ~40× the price), `effort: "medium"` (a balance between quality and waiting time), and **streaming** (`messages.stream(...).get_final_message()`) so a long analysis can't hit an HTTP timeout.
   - **Refusal fallback:** for models that support it (`MODELS_WITH_FALLBACK`: Opus 5.5/5, Sonnet 5.5, Fable 5.2/5.1) the request goes through `client.beta.messages.stream(..., fallbacks="default")`, so if Claude's safety filter wrongly declines a PDF the API retries on a fallback model. Haiku has no server-side fallback, so with Haiku the plain `client.messages.stream(...)` is used and a (rare) refusal is shown as a message.
6. **Error handling** turns every failure into a `GenerationError` with a clear message and HTTP status: no key / rejected key (503), rate limit (503), a PDF Claude can't process (422), network or server problems (502), a refusal (422), a cut-off answer (502).
7. Finally it drops unusable exercises (empty fields, a gap-fill without `___`) and returns the draft.

The endpoint `POST /api/lessons/generate` in `main.py` only checks the upload (size, `%PDF` magic bytes, level hint) and calls `generate_exercises`. It is a plain `def`, not `async def`: FastAPI then runs it in a worker thread, so a 30–60 s analysis doesn't freeze the rest of the API.

### 4.7 `local_generator.py` — free exercises without AI

`generate_exercises_locally(pdf_bytes, count, filename)` runs automatically for every new PDF. It costs nothing and works offline.

1. **Extract text** with `pypdf` (`_extract_text`). If there is (almost) no text, the PDF is probably scanned → error 422 suggesting the Claude button.
2. **Split into sentences** (`_sentences`): undo hyphenation at line ends, re-join sentences that a line break cut in half (the next line starts lower-case, or the previous line is long and ends in a lower-case word like "in"), split on `.`, `!`, `?`, and strip bullets, numbering and labels like "Beispiel:". Short lines without punctuation are treated as headings.
3. **Keep only usable sentences** (`_is_usable`): starts with a capital and ends with `.!?`, 4–22 words, no digits / arrows / `=` / `/` / links / existing `___` gaps (tables and exercises in the PDF), and it must look German: more common German words (*ich, der, ist, nicht…*) than English ones (*the, is, and…*).
4. **Guess the topic** (`_guess_topic`): counts keywords in the text — *Akkusativ, Dativ, Genitiv, Modalverb, Perfekt, Präteritum, Präposition, reflexiv, Possessiv, Pronomen, Nebensatz/Konjunktion, Artikel* — and picks the most frequent. The topic decides which word types become gaps, most important first:

   | Word list | Example gap → hint |
   |-----------|--------------------|
   | `DEF_ARTICLES` | `dem` → (bestimmter Artikel) |
   | `INDEF_ARTICLES` | `einen` → (ein), `keinem` → (kein) |
   | `POSSESSIVES` | `meinem` → (mein), `ihrer` → (ihr) |
   | `PRONOUNS` | `mir` → (ich), `ihn` → (er) |
   | `REFLEXIVE` | `sich` → (Reflexivpronomen) |
   | `MODALS` | `kann` → (können) |
   | `AUXILIARIES` | `ist` → (sein), `hat` → (haben) |
   | `PREPOSITIONS`, `CONJUNCTIONS` | only when they *are* the topic — they are often ambiguous |

   A word is never used when the hint would equal the answer (e.g. *können* → (können)).
5. **Make one gap per sentence** (`_make_gap`) and pick exercises **round-robin** across the word types, so you get a mix rather than ten articles in a row.
6. **Title** = first sensible line of page 1 (else the file name), **level** = first `A1`…`C2` found in the text (else unchanged).

Limits: only gap-fill exercises, the sentences are the PDF's own, and rules can't judge meaning — so the Auto rows should be reviewed. That's what the Claude button is for when you need more.

### 4.8 `ai_service.py` — Gemini (lesson exercises + writing correction)

**Setup:** open `backend/.env` (already created, git-ignored) and paste your key after `GEMINI_API_KEY=`. Create the key at https://aistudio.google.com/apikey. Restart the backend.

**SDK & model:** uses Google's current official package **`google-genai`** (`from google import genai`, `genai.Client(api_key=...)`). The older `google-generativeai` package (with `genai.configure(...)`) is deprecated by Google and Gemini 1.5 models are no longer served, so the default model is **`gemini-3.8-flash`** — change it with `GEMINI_MODEL` in `.env`.

**Shared helper `_generate_json(prompt, schema, system)`:**
- Sends the prompt with `response_mime_type="application/json"` and `response_json_schema=<Pydantic model>.model_json_schema()`, so Gemini must answer with JSON in exactly that shape; the reply is validated again with Pydantic.
- **Automatic fallback:** Gemini's newest model is often overloaded ("503 – high demand"). `_generate_json` therefore tries the models in `MODEL_CHAIN` = `GEMINI_MODEL` followed by `GEMINI_FALLBACK_MODELS` (default `gemini-3.8-flash` → `gemini-3.5-flash` → `gemini-3.6-flash`). A model is skipped when it is busy (5xx), rate-limited (429), not available (404) or doesn't answer within 60 s. If every model refused quickly, it waits 3 s and tries the chain once more. The backend log shows a `Gemini fallback:` line for each skipped model.
- Maps the remaining errors to clear messages: missing or rejected key (401/403), all models busy, network errors, blocked/empty answers, invalid requests.

**`generate_exercises_from_text(text, level, count)`** (Phase 2):
- Prompt as you specified: German teacher, `{count}` gap-fill + `{count}` true/false exercises for CEFR `{level}`, focus on V2-Regel and Wechselpräpositionen, followed by the lesson text.
- A system instruction adds the rules our auto-grading needs: exactly one correct answer, gaps written as `___` plus a hint that is never the answer itself, true/false answers exactly `wahr` / `falsch`.
- Result shape `AIExercise` = the `Exercise` table's fields (`exercise_type`, `question_text`, `correct_answer`); `id` and `lesson_id` are set by the endpoint. Unusable items are dropped: gap-fill without `___`, gap-fill whose hint equals the answer (e.g. `(ich)` → `ich`), true/false not wahr/falsch.
- `extract_pdf_text(path)` reads the lesson's PDF with pypdf (lessons store a PDF, not text). Scanned PDFs → 422.
- The endpoint `POST /api/lessons/{id}/generate-exercises` checks the lesson and that its PDF is inside `storage/`, calls Gemini, **inserts** the exercises and returns the updated lesson. Each click adds a new set (5 + 5 by default).

**`correct_german_text(user_text)`** (Phase 3): your prompt verbatim (strict but encouraging tutor, A2/B1, V2-Regel, Adjektivdeklination, Dativ/Akkusativ). Returns `FreeTextCorrection` = `corrected_text`, `score` (0–10), `feedback_pt_br`. Empty or >5000-character texts are rejected before calling Gemini. Nothing is saved.

### 4.9 `requirements.txt`
A frozen list of the exact package versions installed in `.venv` (FastAPI, Uvicorn, SQLModel, python-multipart, pypdf, anthropic, google-genai, python-dotenv and their dependencies). Regenerate after installing something new: `pip freeze > requirements.txt`.

---

## 5. Frontend in detail

### 5.1 Tooling files

- **`index.html`** — the only HTML page. It contains `<div id="root">` and loads `src/main.tsx`. Vite injects everything else.
- **`vite.config.ts`** — enables the React plugin (JSX transform + Fast Refresh, which updates components in the browser without losing state).
- **`tailwind.config.js`** — `content` lists the files Tailwind scans for class names. Only classes it finds there end up in the final CSS, keeping it small. `theme.extend.colors.de` defines the German colour palette (see §5.2).
- **`postcss.config.js`** — Vite pipes CSS through PostCSS, which runs Tailwind (generates the utility classes) and Autoprefixer (adds vendor prefixes for older browsers).
- **`tsconfig.app.json`** — TypeScript settings. Notable: `verbatimModuleSyntax` requires type-only imports to be written `import type { … }` (you'll see this throughout the code); `noUnusedLocals` makes unused variables an error.

> We use **Tailwind CSS v3** because you asked for `tailwind.config.js`. Tailwind v4 moves configuration into CSS and no longer uses that file by default.

### 5.2 Colours — Schwarz-Rot-Gold

The palette lives in `tailwind.config.js` under `colors.de`, so every class is written like `bg-de-red`, `text-de-gold`, `border-t-de-black`:

| Token          | Hex       | Used for |
|----------------|-----------|----------|
| `de-black`     | `#000000` | Header background, type badges, black accents |
| `de-ink`       | `#1A1A1A` | Body text (softer than pure black) |
| `de-red`       | `#DD0000` | Primary buttons, active nav item, icons, "wrong" feedback |
| `de-red-dark`  | `#B00000` | Button hover, error text |
| `de-red-soft`  | `#FDECEC` | Error / drag-over backgrounds |
| `de-gold`      | `#FFCE00` | Level badges, selected level, focus rings, logo |
| `de-gold-soft` | `#FFF6CC` | Light gold background (spare) |
| `de-gold-deep` | `#B08A00` | **Chart bars and progress bars** |

Why a separate `de-gold-deep`? Flag gold on a white background has a contrast of only ~1.5:1, so thin bars would be hard to see. `#B08A00` keeps the gold hue but passes the 3:1 contrast that graphics need (it was checked with a palette-validation script). Text is never drawn in gold — gold is used as a *background* with black text (like the level badges).

The flag itself appears in several places: the black header followed by a red and a gold stripe, the vertical stripe on the dashboard hero and the "Übungen" heading (`.flag-stripe`), the hover stripe on lesson cards, and the black/red/gold top borders on the stat tiles and upload sections.

### 5.3 `src/index.css`
```css
@tailwind base;        /* CSS reset ("preflight") */
@tailwind components;  /* component classes, including ours below */
@tailwind utilities;   /* all utility classes: flex, p-4, text-sm, … */
```
Inside `@layer components` we define reusable classes so the same look isn't copy-pasted everywhere:

| Class | What it is |
|-------|------------|
| `.btn-primary` | Red button with white text, gold focus ring |
| `.btn-secondary` | White outlined button |
| `.input` | Text input with gold focus ring |
| `.card` | White rounded box with border and shadow |
| `.level-badge` | Gold pill with black bold text (A1, B2, …) |
| `.flag-stripe` / `.flag-stripe-x` | Black-red-gold gradient, vertical / horizontal |

`@apply` reuses Tailwind utilities inside normal CSS, and `theme('colors.de.red')` reads a colour from the Tailwind config.

### 5.4 `src/main.tsx` — entry point
Finds `#root` and renders `<App/>` wrapped in:
- `<StrictMode>` — development-only checks; it intentionally runs effects twice in dev to surface bugs (so you may see two `GET` requests in the network tab — that's expected).
- `<BrowserRouter>` — enables client-side routing with real URLs (`/lessons/1`) via `react-router-dom`.

### 5.5 `src/App.tsx` — layout, navigation and routes
- A black header with the logo and three `NavLink`s: **Übersicht**, **Lektionen**, **Hochladen**. `NavLink` knows whether its URL is the current one, and the active link turns red. (`end` on the `/` link stops it from being "active" on every page.) On narrow screens only the icons are shown.
- Below the header: a red and a gold stripe, completing the flag.
- `<Routes>` maps URLs to pages:

| URL | Component |
|-----|-----------|
| `/` | `ProgressDashboard` |
| `/lessons` | `LessonList` |
| `/lessons/:lessonId` | `LessonView` (`:lessonId` is a URL parameter) |
| `/upload` | `UploadLesson` |
| anything else | "Seite nicht gefunden" |

### 5.6 `src/types.ts`, `src/constants.ts`, `src/format.ts`
- **`types.ts`** — TypeScript interfaces mirroring the backend schemas: lessons, exercises, attempts, the upload payload (`NewLesson`, `ExerciseDraft`) and the whole `Stats` response. **If you change a schema in `models.py` or `stats.py`, update the matching interface here.**
- **`constants.ts`** — `LEVELS` (A1–C2), `EXERCISE_TYPES`, and the German labels / English instructions per type. Add a new exercise type here and it appears in the upload form, the lesson page and the dashboard.
- **`format.ts`** — `pct(0.667)` → `"67 %"`, `shortDate` / `longDate` for chart labels, `relativeTime` (`"vor 5 Minuten"`, using the browser's built-in `Intl.RelativeTimeFormat`), `formatBytes` for file sizes. Dates like `"2026-11-13"` are parsed as *local* dates on purpose — `new Date("2026-11-13")` would be read as UTC midnight and could show the previous day.

### 5.7 `src/api.ts` — talking to the backend
- `API_BASE_URL` defaults to `http://localhost:8000`. You can override it by creating `frontend/.env.local` with `VITE_API_URL=http://…` (Vite exposes only variables starting with `VITE_`).
- `axios.create({ baseURL })` makes a pre-configured client so calls only need the path.
- `fetchLessons()`, `fetchLesson(id)`, `submitAttempt(exerciseId, userAnswer)` — typed requests.
- `createLesson(lesson)` builds a `FormData`: text fields, `exercises` as a JSON string, and the PDF file if there is one. axios sets the multipart `Content-Type` header (including the required "boundary") automatically.
- `generateFromPdf(source, pdf, count, level?)` sends the PDF to `/api/lessons/generate/local` (free) or `/api/lessons/generate/ai` (Claude) and returns the draft (`GeneratedLesson`).
- `generateLessonExercises(lessonId, count)` → Gemini adds exercises to a saved lesson; `correctFreeText(text)` → Gemini correction.
- `fetchStats()` sends `tz_offset_minutes`. JavaScript's `getTimezoneOffset()` returns minutes *west* of UTC (Berlin = −60), so it's negated.
- `errorMessage(err, fallback)` extracts FastAPI's `detail` message (e.g. "The uploaded file is not a PDF") so the UI can show the real reason.
- `pdfUrl(path)` builds the full URL to a PDF served from `/files/`.

### 5.8 `src/components/ProgressDashboard.tsx` — "Übersicht"
Loads `GET /api/stats` once and renders, top to bottom:

1. **Hero card** — a greeting that depends on your data (no answers yet / current streak / "zuletzt gelernt vor 3 Tagen"), a button to the next lesson (**Fehler wiederholen** if a lesson has mistakes, otherwise **Weiterlernen** for the first one that isn't perfect), and a link to the upload page.
2. **Four stat tiles** — Genauigkeit, Lernserie, Gemeisterte Übungen, Abgeschlossene Lektionen, each with a one-line explanation underneath and a black/red/gold top border.
3. **Das solltest du verbessern** (`FocusTopics`) — one card per grammar topic with open mistakes: number of open mistakes, all-time accuracy, the mistakes themselves (your answer struck through, the right one in green) and buttons to the lessons to retry, with their status badge. If nothing is open: "Keine offenen Fehler".
4. **Aktivität** — `ActivityChart` with answers per day for the last 30 days.
5. **Genauigkeit** — `MeterBar`s for accuracy per level and per exercise type.
6. **Lektionen table** — every lesson with a progress bar (mastered / total), a **Letzter Durchgang** column (`StatusBadge`: Perfekt / Wiederholen / Läuft / Neu plus the score of the latest try, and how many tries), accuracy and "last studied". A green check marks perfect lessons. The table scrolls horizontally on small screens.
7. **Schwierigste Übungen** — your weakest exercises of all time with the correct answer and an **Üben** button.
8. **Letzte Antworten** — your last 10 answers, each with a ✓/✗ icon (with an accessible label, not colour alone), your answer, and the correct one if you were wrong.

`StatTile`, `Panel`, `Breakdown`, `StatusBadge` and `FocusTopics` at the bottom of the file are small helper components used only on this page.

### 5.9 `src/components/charts/ActivityChart.tsx`
A column chart built from plain `div`s (no chart library):
- `niceTicks(max)` rounds the y-axis up to a clean value (e.g. max 7 → ticks 0, 2, 4, 6, 8) so gridlines sit on round numbers.
- Each day is a full-height, focusable slot (a big hover target); inside it a bar at most 24 px wide, with 4 px rounded top corners, height = `attempts / top`.
- **Hover or Tab onto a day** → a black tooltip shows the date, number of answers, correct answers and accuracy; the other bars fade so the selected one stands out.
- X-axis labels: every 7th day plus "Heute".
- **"Als Tabelle anzeigen"** opens the same numbers as a table — useful for screen readers and exact values.

### 5.10 `src/components/charts/MeterBar.tsx`
One horizontal bar: label on the left, a grey track with a gold fill proportional to the value, the percentage on the right. It uses `role="meter"` with `aria-value*` attributes so screen readers announce the value, and shows "x von y richtig" on hover.

### 5.11 `src/components/LessonList.tsx` — "Lektionen"
- **State:** `lessons`, `loading`, `error`. `useEffect(..., [])` fetches once after the first render.
- Each lesson is a `<Link>` card with title, topic, a PDF icon if a file is attached, and the gold level badge. On hover a black-red-gold stripe appears on the left.
- **Neue Lektion** button → upload page.

### 5.12 `src/components/UploadLesson.tsx` — "Hochladen"
A form in three sections (black / red / gold top borders):

1. **Lektion** — title, grammar topic, and level as six toggle buttons (`aria-pressed` tells screen readers which is selected).
2. **PDF (optional)** — a drop zone. You can drag a file onto it (`onDragOver` / `onDrop`) or click it, which opens the hidden `<input type="file">` through a `ref`. `pickFile` rejects non-PDFs and files over 50 MB *before* uploading. Once chosen, the file name and size are shown with an ✕ to remove it.
   - **Free and automatic:** choosing a PDF immediately calls `generate('local', file)`. Rows it creates get an **Auto** badge.
   - **Claude on demand:** the `GeneratorPanel` below the file shows the status message, an **Anzahl** selector (5/10/15/20), **Neu erstellen** (free generator again) and **Mit Claude verbessern** (`generate('ai', file)`, rows get a **KI** badge). Claude is never called unless you click that button.
   - **What gets filled:** title and topic only if you left them empty (and something was detected); the level only if you haven't clicked a level yourself (`levelTouched`) — if you did, your level is sent to Claude as a hint. Exercises you typed yourself are always kept; a new generation replaces the previously generated rows. Replacing Claude's (paid) rows asks for confirmation first.
   - `genRequest` is a counter: if you remove or replace the PDF while a generation is still running, the late answer is ignored.
   - **Lektion speichern** is disabled while a generation runs. Question fields are two-line, resizable boxes so long sentences and their hints stay visible.
3. **Übungen** — a dynamic list. Each row has a type selector, a question and an answer field; placeholders change with the type to show an example. **Übung hinzufügen** appends a row (copying the previous row's type); the bin icon removes one.
   - Each row has a stable `key` (from a counter) so React keeps the right text in the right input when you delete a row in the middle.

On submit:
- Completely empty rows are ignored; a row with only a question *or* only an answer is reported as an error.
- `createLesson(...)` is called; on success you're taken to the new lesson's page, on failure the backend's message is shown in a red box.

### 5.13 `src/components/LessonView.tsx` — split screen
- `useParams()` reads `:lessonId` from the URL; it's converted to a number `id`.
- `useEffect(..., [id])` fetches the lesson **and** your latest try (`Promise.all`) whenever the id changes.
- **Tries:** `trial` holds the current try. If there is none yet, `currentTrial()` creates one with your first answer. The pending request is kept in a ref, so two quick answers share one try instead of creating two. `handleAnswer` saves the answer and adds it to `trial.answers`, which locks that card.
- **`TrialBar`** (above the exercises): before the first answer, a gold note "Ein Versuch pro Übung"; then "3 / 10 beantwortet · 2 richtig · 1 Fehler" with a green/red bar and a **Neu starten** button (asks for confirmation; given answers stay saved).
- **`TrialResult`** (below the exercises, once every exercise is answered): the score, and **Lektion wiederholen** (or **Nochmal üben** when perfect). `handleRetry` starts a new try and bumps `round`, which is part of each card's `key`, so all cards reset.
- Rendering logic:
  - If fetching *this* id failed → error message.
  - If the lesson for *this* id hasn't arrived yet (`!lesson || lesson.id !== id`) → spinner. Comparing ids avoids briefly showing the previous lesson when navigating between lessons.
  - Otherwise → header (back arrow to the lesson list, title, level badge, topic) + split layout.
- **Layout:** `grid grid-cols-1 lg:grid-cols-2` — one column on small screens (PDF on top, exercises below), side by side on large screens (≥1024 px).
- **Left pane:** an `<iframe src={pdfUrl(...)}>`. The browser's built-in PDF viewer renders the file (zoom, page navigation, search all come for free). Without a PDF, a placeholder is shown.
- **Right pane:** the "Übungen" heading with a small flag stripe, then a list of `ExerciseCard`s, then the `FreeTextExercise` writing box.
- **KI-Übungen generieren** (only for lessons with a PDF): calls `generateLessonExercises`, shows a spinner, then replaces `lesson` with the updated one from the server — the list refreshes, and existing cards keep their state because they're keyed by exercise id. A green/red message reports how many were added or what went wrong.

### 5.14 `src/components/ExerciseCard.tsx` — one exercise
- **Props:** `exercise`, its display `number`, `result` (the answer already given in the current try, if any) and `onSubmit` (provided by `LessonView`, which knows the current try).
- **State:** `answer` (input text), `submitting`, `error`. The result is owned by the parent.
- **One answer:** once `result` is set, the card is **locked**: the input becomes read-only, the Prüfen button disappears and a lock icon shows. Before that, a small hint says "Nur ein Versuch pro Durchgang".
- **`handleSubmit`:**
  1. `event.preventDefault()` stops the browser's default form submission (which would reload the page).
  2. Ignores empty answers (and anything after the card is locked).
  3. Calls `onSubmit`; on failure shows the server's message (e.g. the 409 "already answered").
- The card border and feedback box turn green ("Richtig!") or red (with the correct answer), always together with an icon and text.
- Pressing **Enter** submits, because it's a `<form>` with a submit button.
- Type label (black badge) and instruction come from `constants.ts`.
- **Wahr/Falsch exercises** show two buttons instead of the text field; one click is your answer (`wahr` / `falsch`), and both buttons are then disabled.

### 5.15 `src/components/FreeTextExercise.tsx` — free writing with Gemini
- A textarea (max. 5000 characters, with a counter) and a **Korrigieren** button that calls `correctFreeText`.
- The result shows:
  - the **score** as a big number and a bar, coloured and labelled by range (8–10 *Sehr gut!*, 5–7 *Gut — weiter so!*, 0–4 *Weiter üben!*);
  - the **corrected version** with a word-level diff (`WordDiff`, a longest-common-subsequence comparison of your words and Gemini's): new/changed words highlighted green, removed words struck through red — or "Keine Fehler gefunden" if nothing changed;
  - the **explanation in Portuguese** (`feedback_pt_br`), line breaks preserved.

---

## 6. Common tasks

### Add a new lesson
Use the **Hochladen** page. For bulk imports you can also use the API with curl (see §4.3) or Python from `backend/`:
```python
from sqlmodel import Session
from database import engine
from models import Lesson, Exercise

with Session(engine) as s:
    l = Lesson(title="Lektion 2: Dativ", grammar_topic="Dativ – Präpositionen",
               level="A2", pdf_file_path="pdfs/dativ.pdf")
    s.add(l); s.flush()
    s.add(Exercise(lesson_id=l.id, exercise_type="gap-fill",
                   question_text="Ich fahre mit ___ Bus. (der)", correct_answer="dem"))
    s.commit()
```
…and copy `dativ.pdf` into `backend/storage/pdfs/`.

### Inspect your progress data
```bash
cd backend
sqlite3 deutsch.db "SELECT e.question_text, a.user_answer, a.is_correct, a.timestamp
                    FROM attempt a JOIN exercise e ON e.id = a.exercise_id
                    ORDER BY a.timestamp DESC;"
```
(Or open `deutsch.db` with a GUI like *DB Browser for SQLite*.)

### Change a table
1. Edit the class in `models.py` (and the matching schema / TypeScript type).
2. New **table**: nothing else to do, `create_all` creates it on the next start. New **column** in an existing table: add an `ALTER TABLE … ADD COLUMN` step to `_migrate()` in `database.py` (see the `trial_id` example), so your data is kept. Back up `deutsch.db` first (`cp deutsch.db deutsch.db.bak`).
3. Only if you don't care about your data: `python init_db.py --reset` (⚠ deletes all attempts).

---

## 7. Troubleshooting

| Symptom | Likely cause / fix |
|---------|--------------------|
| "Could not load lessons / statistics" | Backend not running, or not on port 8000. Check http://localhost:8000/api/health. |
| Backend port is open but requests hang | The `--reload` worker crashed after a code change. Look at the backend terminal for the error, then stop it (Ctrl+C) and start it again. |
| "No text found in this PDF" | The PDF is scanned (images). Use *Mit Claude verbessern* (Claude reads images) or type the exercises. |
| Auto exercises are odd or ambiguous | Rules can't judge meaning: edit/delete those rows, or use *Mit Claude verbessern*. |
| "No Gemini API key configured" | Paste your key after `GEMINI_API_KEY=` in `backend/.env`, restart the backend. |
| "Gemini is overloaded right now (all models busy)" | Google's servers are at capacity; wait a few minutes. You can add more fallbacks with `GEMINI_FALLBACK_MODELS=` in `backend/.env`. |
| Gemini answers take 30–60 s | The main model was busy and a fallback answered — normal during peak hours. |
| "No Claude API key configured" after clicking *Mit Claude verbessern* | Create `backend/.env` from `.env.example`, paste your key, restart the backend. |
| "The Claude API key was rejected" | The key is wrong or was revoked — create a new one in the Anthropic Console. |
| Upload fails with "Form data requires python-multipart" | Run `pip install -r requirements.txt` in the activated venv. |
| Browser console shows a **CORS** error | You opened the frontend from an origin not in `allow_origins` (e.g. a different port). Add it in `main.py`. |
| Lesson list shows "No lessons yet" | Upload one on **Hochladen**, or run `python init_db.py` in `backend/`. |
| PDF pane is blank / 404 | File missing from `backend/storage/pdfs/`, or `pdf_file_path` doesn't match the filename. |
| `ModuleNotFoundError: fastapi` | The venv isn't active — run `source .venv/bin/activate` or use `.venv/bin/uvicorn`. |
| Changed a model but the column doesn't exist | `create_all` doesn't alter tables; run `python init_db.py --reset`. |

---

## 8. Ideas for next phases
- Edit / delete lessons from the UI (`PUT` / `DELETE /api/lessons/{id}`).
- Grammar-topic breakdown on the dashboard (accuracy per `grammar_topic`).
- Spaced repetition: re-show exercises you got wrong.
- More exercise types (multiple choice, word order) — add to `exercise_type`, then `constants.ts` and a rendering branch in `ExerciseCard`.
- Optional answer leniency (ignore final punctuation, accept several correct answers).
