import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, ChevronRight, FileText, Loader2, Plus } from 'lucide-react'
import { fetchLessons } from '../api'
import type { Lesson } from '../types'

export default function LessonList() {
  const [lessons, setLessons] = useState<Lesson[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetchLessons()
      .then(setLessons)
      .catch(() => setError('Could not load lessons. Is the backend running on port 8000?'))
      .finally(() => setLoading(false))
  }, [])

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8">
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Meine Lektionen</h1>
        <Link to="/upload" className="btn-primary">
          <Plus className="h-4 w-4" /> Neue Lektion
        </Link>
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-stone-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      )}

      {error && <p className="rounded-md bg-de-red-soft p-4 text-de-red-dark">{error}</p>}

      {!loading && !error && lessons.length === 0 && (
        <p className="text-stone-500">
          No lessons yet.{' '}
          <Link to="/upload" className="font-medium text-de-red hover:underline">
            Upload your first one.
          </Link>
        </p>
      )}

      <ul className="space-y-3">
        {lessons.map((lesson) => (
          <li key={lesson.id}>
            <Link
              to={`/lessons/${lesson.id}`}
              className="card group relative flex items-center gap-4 overflow-hidden p-4 pl-6 transition hover:border-de-black hover:shadow-md"
            >
              <div className="flag-stripe absolute inset-y-0 left-0 w-1.5 opacity-0 transition group-hover:opacity-100" />
              <BookOpen className="h-6 w-6 shrink-0 text-de-red" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{lesson.title}</p>
                <p className="truncate text-sm text-stone-500">{lesson.grammar_topic}</p>
              </div>
              {lesson.pdf_file_path && <FileText className="h-4 w-4 text-stone-400" aria-label="has PDF" />}
              <span className="level-badge">{lesson.level}</span>
              <ChevronRight className="h-5 w-5 text-stone-400 group-hover:text-de-black" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
