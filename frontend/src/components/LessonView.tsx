import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Loader2, RotateCcw, Sparkles, Trophy } from 'lucide-react'
import {
  errorMessage,
  fetchLatestTrial,
  fetchLesson,
  generateLessonExercises,
  pdfUrl,
  startTrial,
  submitAttempt,
} from '../api'
import type { AttemptResult, LessonWithExercises, Trial } from '../types'
import ExerciseCard from './ExerciseCard'
import FreeTextExercise from './FreeTextExercise'
import LessonEbookReader from './LessonEbookReader'

export default function LessonView() {
  const id = Number(useParams().lessonId)
  const [lesson, setLesson] = useState<LessonWithExercises | null>(null)
  const [failedId, setFailedId] = useState<number | null>(null)
  const [generating, setGenerating] = useState(false)
  const [genMessage, setGenMessage] = useState<{ ok: boolean; text: string } | null>(null)
  // The current try ("Durchgang"). null = none yet; it is created with your first answer.
  const [trial, setTrial] = useState<Trial | null>(null)
  const pendingTrial = useRef<Promise<Trial> | null>(null)
  const [round, setRound] = useState(0) // bumped on retry so the cards reset
  const [restarting, setRestarting] = useState(false)
  const [trialError, setTrialError] = useState<string | null>(null)
  const exercisesTop = useRef<HTMLDivElement>(null)
  const [slowId, setSlowId] = useState<number | null>(null) // lesson the backend is still writing / upgrading
  const [finishing, setFinishing] = useState(false) // the answer that may complete the lesson is being saved
  // What the backend reported when a try reached 100%: the next curriculum lesson (written automatically).
  const [progressed, setProgressed] = useState<{ lessonId: number; result: AttemptResult } | null>(null)

  async function currentTrial(): Promise<Trial> {
    if (trial && trial.lesson_id === id) return trial
    pendingTrial.current ??= startTrial(id) // two quick answers share one new try
    return pendingTrial.current
  }

  async function handleAnswer(exerciseId: number, value: string) {
    const t = await currentTrial()
    // The last open answer of a so-far perfect try: if it is right, the backend also writes the next lesson.
    const others = (lesson?.exercises ?? []).filter((e) => e.id !== exerciseId)
    const given = new Map((trial?.id === t.id ? trial.answers : t.answers).map((a) => [a.exercise_id, a]))
    const last = others.every((e) => given.get(e.id)?.is_correct)
    if (last) setFinishing(true)
    try {
      const result = await submitAttempt(t.id, exerciseId, value)
      if (result.lesson_completed) setProgressed({ lessonId: id, result })
      setTrial((prev) => {
        const base = prev && prev.id === t.id ? prev : t
        return { ...base, answers: [...base.answers.filter((a) => a.exercise_id !== exerciseId), result] }
      })
    } finally {
      if (last) setFinishing(false)
    }
  }

  async function handleRetry() {
    setRestarting(true)
    setTrialError(null)
    try {
      const fresh = await startTrial(id)
      pendingTrial.current = null
      setTrial(fresh)
      setRound((r) => r + 1)
      exercisesTop.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    } catch (err) {
      setTrialError(errorMessage(err, 'Could not start a new try. Is the backend running?'))
    } finally {
      setRestarting(false)
    }
  }

  async function handleGenerate() {
    if (!lesson) return
    setGenerating(true)
    setGenMessage(null)
    const before = lesson.exercises.length
    try {
      const updated = await generateLessonExercises(lesson.id)
      setLesson(updated) // refreshes the exercise list; existing cards keep their state (keyed by id)
      setGenMessage({ ok: true, text: `${updated.exercises.length - before} neue Übungen hinzugefügt.` })
    } catch (err) {
      setGenMessage({ ok: false, text: errorMessage(err, 'Could not generate exercises. Is the backend running?') })
    } finally {
      setGenerating(false)
    }
  }

  useEffect(() => {
    pendingTrial.current = null
    const slow = window.setTimeout(() => setSlowId(id), 4000)
    // Load the lesson AND your latest try, so a reload doesn't give you a free second answer.
    Promise.all([fetchLesson(id), fetchLatestTrial(id)])
      .then(([l, t]) => {
        setTrial(t)
        setLesson(l)
      })
      .catch(() => setFailedId(id))
      .finally(() => window.clearTimeout(slow))
    return () => window.clearTimeout(slow)
  }, [id])

  if (failedId === id) {
    return <p className="m-8 rounded-md bg-red-50 p-4 text-red-700">Could not load this lesson.</p>
  }
  // Show the spinner until the lesson for the *current* URL has arrived.
  if (!lesson || lesson.id !== id) {
    return (
      <div className="p-8 text-stone-500" role="status">
        <p className="flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
        {slowId === id && (
          <p className="mt-3 max-w-prose text-sm">
            Die Lektion wird gerade automatisch aufbereitet (Lesetext, Bilder, Grammatik und Übungen). Beim ersten
            Öffnen kann das ein paar Minuten dauern — bitte lass diese Seite offen.
          </p>
        )}
      </div>
    )
  }

  const activeTrial = trial?.lesson_id === id ? trial : null
  const answers = new Map<number, AttemptResult>((activeTrial?.answers ?? []).map((a) => [a.exercise_id, a]))
  const total = lesson.exercises.length
  const answered = lesson.exercises.filter((e) => answers.has(e.id)).length
  const correct = lesson.exercises.filter((e) => answers.get(e.id)?.is_correct).length
  const mistakes = answered - correct
  const complete = total > 0 && answered === total
  // Lessons with a "Freies Schreiben" exercise have the AI tutor inside the exercise list already.
  const hasFreeWriting = lesson.exercises.some((e) => e.exercise_type === 'free-writing')

  return (
    <div className="flex flex-1 flex-col print:block">
      {/* Lesson header */}
      <div className="flex items-center gap-3 border-b border-stone-200 bg-white px-4 py-3 print:hidden">
        <Link to="/lessons" className="rounded p-1 text-stone-500 hover:bg-stone-100 hover:text-de-ink" aria-label="Back to lessons">
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <h1 className="font-semibold">{lesson.title}</h1>
        <span className="level-badge">{lesson.level}</span>
        <span className="hidden text-sm text-stone-500 sm:inline">{lesson.grammar_topic}</span>
      </div>

      {/* Split screen: PDF or e-book left, exercises right (stacked on small screens) */}
      <div className="grid flex-1 grid-cols-1 lg:grid-cols-2 print:block">
        <section className="flex min-h-[60vh] flex-col border-stone-200 bg-stone-100 lg:border-r print:block print:min-h-0 print:border-0 print:bg-white">
          {lesson.pdf_file_path ? (
            <iframe
              src={pdfUrl(lesson.pdf_file_path)}
              title={`PDF: ${lesson.title}`}
              className="h-full w-full flex-1"
            />
          ) : (
            <LessonEbookReader lesson={lesson} />
          )}
        </section>

        <section className="overflow-y-auto p-4 lg:p-6 print:hidden">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <span className="flag-stripe h-5 w-1.5 rounded-sm" /> Übungen
            </h2>
            {lesson.pdf_file_path && (
              <button
                type="button"
                onClick={handleGenerate}
                disabled={generating}
                title="Gemini reads this lesson's PDF and adds 5 Lückentexte + 5 Wahr/Falsch exercises"
                className="inline-flex items-center gap-1.5 rounded-md bg-de-black px-3 py-1.5 text-sm font-medium text-white transition hover:bg-de-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-de-gold disabled:opacity-60"
              >
                {generating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4 text-de-gold" />
                )}
                {generating ? 'Gemini erstellt Übungen …' : 'KI-Übungen generieren'}
              </button>
            )}
          </div>
          {genMessage && (
            <p
              role="status"
              className={`mb-4 rounded-md p-3 text-sm ${
                genMessage.ok ? 'bg-green-50 text-green-800' : 'bg-de-red-soft text-de-red-dark'
              }`}
            >
              {genMessage.text}
            </p>
          )}
          <div ref={exercisesTop} className="scroll-mt-4" />
          {total > 0 && (
            <TrialBar
              answered={answered}
              correct={correct}
              mistakes={mistakes}
              total={total}
              restarting={restarting}
              onRetry={handleRetry}
            />
          )}
          {trialError && <p className="mb-4 rounded-md bg-de-red-soft p-3 text-sm text-de-red-dark">{trialError}</p>}

          {total === 0 ? (
            <p className="text-stone-500">This lesson has no exercises yet.</p>
          ) : (
            <ol className="space-y-4">
              {lesson.exercises.map((exercise, index) => (
                <li key={`${round}-${exercise.id}`}>
                  <ExerciseCard
                    exercise={exercise}
                    number={index + 1}
                    result={answers.get(exercise.id)}
                    onSubmit={(value) => handleAnswer(exercise.id, value)}
                  />
                </li>
              ))}
            </ol>
          )}

          {finishing && (
            <p role="status" className="mt-4 flex items-start gap-2 rounded-md border border-de-gold bg-de-gold-soft p-3 text-sm">
              <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
              Letzte Antwort wird geprüft. Wenn alles richtig ist, wird gleich die nächste Lektion geschrieben — das
              kann ein paar Minuten dauern.
            </p>
          )}

          {complete && (
            <TrialResult
              correct={correct}
              total={total}
              restarting={restarting}
              onRetry={handleRetry}
              progression={progressed?.lessonId === id ? progressed.result : null}
            />
          )}

          {!hasFreeWriting && (
            <div className="mt-8">
              <FreeTextExercise topic={lesson.grammar_topic} />
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------

function RetryButton(props: { label: string; restarting: boolean; onRetry: () => void; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={props.onRetry}
      disabled={props.restarting}
      className={props.primary ? 'btn-primary' : 'btn-secondary px-3 py-1.5 text-sm'}
    >
      {props.restarting ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
      {props.label}
    </button>
  )
}

/** Progress of the current try, shown above the exercises. */
function TrialBar(props: {
  answered: number
  correct: number
  mistakes: number
  total: number
  restarting: boolean
  onRetry: () => void
}) {
  const { answered, correct, mistakes, total } = props
  if (answered === 0) {
    return (
      <p className="mb-4 rounded-md border border-de-gold bg-de-gold-soft p-3 text-sm text-de-ink">
        <strong>Ein Versuch pro Übung.</strong> Deine erste Antwort zählt und wird gespeichert. Danach kannst du die
        Lektion so oft wiederholen, wie du willst.
      </p>
    )
  }
  return (
    <div className="card mb-4 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>
          <strong className="tabular-nums">
            {answered} / {total}
          </strong>{' '}
          beantwortet · <span className="text-green-700">{correct} richtig</span>
          {mistakes > 0 && <span className="text-de-red-dark"> · {mistakes} Fehler</span>}
        </span>
        {answered < total && (
          <RetryButton
            label="Neu starten"
            restarting={props.restarting}
            onRetry={() => {
              if (window.confirm('Diesen Durchgang abbrechen und neu anfangen? Deine bisherigen Antworten bleiben gespeichert.')) {
                props.onRetry()
              }
            }}
          />
        )}
      </div>
      {/* Segmented bar: green = right, red = wrong, grey = still open */}
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-stone-100" aria-hidden>
        {correct > 0 && <div className="bg-green-600" style={{ width: `${(correct / total) * 100}%` }} />}
        {mistakes > 0 && <div className="bg-de-red" style={{ width: `${(mistakes / total) * 100}%` }} />}
      </div>
    </div>
  )
}

/** Shown when every exercise of the try is answered. */
function TrialResult(props: {
  correct: number
  total: number
  restarting: boolean
  onRetry: () => void
  progression: AttemptResult | null
}) {
  const { correct, total, progression } = props
  const perfect = correct === total
  return (
    <div
      role="status"
      className={`mt-6 rounded-lg border-2 p-5 ${perfect ? 'border-green-500 bg-green-50' : 'border-de-red bg-de-red-soft'}`}
    >
      <div className="flex flex-wrap items-center gap-4">
        <Trophy className={`h-10 w-10 shrink-0 ${perfect ? 'text-de-gold-deep' : 'text-de-red'}`} />
        <div className="min-w-0 flex-1">
          <p className="text-2xl font-bold tabular-nums">
            {correct} / {total} richtig
          </p>
          <p className="text-sm text-stone-700">
            {perfect
              ? 'Perfekt! Diese Lektion sitzt. 🎉'
              : `${total - correct} Fehler — wiederhole die Lektion, bis alles richtig ist. Deine Fehler sind im Dashboard gespeichert.`}
          </p>
        </div>
        <RetryButton
          primary={!perfect}
          label={perfect ? 'Nochmal üben' : 'Lektion wiederholen'}
          restarting={props.restarting}
          onRetry={props.onRetry}
        />
      </div>
      {perfect && progression?.next_lesson_id != null && (
        <Link to={`/lessons/${progression.next_lesson_id}`} className="btn-primary mt-4">
          Weiter zur nächsten Lektion <ArrowRight className="h-4 w-4" />
        </Link>
      )}
      {perfect && progression?.curriculum_finished && (
        <p className="mt-3 text-sm text-stone-700">Das war die letzte Lektion des Lehrplans. Glückwunsch!</p>
      )}
      {perfect && progression?.generation_error && (
        <p className="mt-3 text-sm text-de-red-dark">
          Die nächste Lektion konnte noch nicht geschrieben werden: {progression.generation_error}
        </p>
      )}
    </div>
  )
}
