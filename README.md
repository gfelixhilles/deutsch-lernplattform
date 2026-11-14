# Deutsch Lernplattform

A personal platform for studying German: store PDF lessons, do interactive exercises, and track every attempt in a database.

| Part     | Stack                                          | Port |
|----------|------------------------------------------------|------|
| Backend  | Python · FastAPI · SQLModel · SQLite           | 8000 |
| Frontend | Vite · React · TypeScript · Tailwind CSS       | 5173 |

## Quick start

Open **two terminals**.

**Terminal 1 — backend**
```bash
cd backend
source .venv/bin/activate          # (first time only: python3 -m venv .venv && pip install -r requirements.txt)
python init_db.py                  # creates deutsch.db + mock lesson (safe to re-run)
cp .env.example .env               # optional, first time only: Claude API key for 'Mit Claude verbessern'
uvicorn main:app --reload --port 8000
```

**Terminal 2 — frontend**
```bash
cd frontend
npm install                        # first time only
npm run dev
```

Open http://localhost:5173 — **Übersicht** (progress dashboard), **Lektionen** (study), **Hochladen** (add lessons — exercises are created from the PDF for free; Claude on demand). API docs (Swagger UI): http://localhost:8000/docs

Full explanation of every file: [docs/DOCUMENTATION.md](docs/DOCUMENTATION.md)
