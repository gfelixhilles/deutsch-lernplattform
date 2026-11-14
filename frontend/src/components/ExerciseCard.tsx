import { useState, type FormEvent } from 'react'
import { Check, CheckCircle2, Loader2, Lock, Send, X, XCircle } from 'lucide-react'
import { errorMessage } from '../api'
import { TYPE_INSTRUCTIONS, TYPE_LABELS } from '../constants'
import type { AttemptResult, Exercise } from '../types'

interface Props {
  exercise: Exercise
  number: number
  /** The answer already given in the current try. When set, the card is locked. */
  result?: AttemptResult
  /** Saves the answer (the parent knows the current try). */
  onSubmit: (value: string) => Promise<void>
}

/**
 * One exercise. You get ONE answer per lesson try: after "Prüfen" the card is
 * locked and shows whether you were right. To answer again, start a new try
 * ("Lektion wiederholen").
 */
export default function ExerciseCard({ exercise, number, result, onSubmit }: Props) {
  const [answer, setAnswer] = useState(result?.user_answer ?? '')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const locked = result !== undefined

  async function submit(value: string) {
    if (!value.trim() || locked || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      await onSubmit(value)
    } catch (err) {
      setError(errorMessage(err, 'Could not submit your answer.'))
    } finally {
      setSubmitting(false)
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    submit(answer)
  }

  const isTrueFalse = exercise.exercise_type === 'true-false'
  const shownAnswer = result?.user_answer ?? answer
  const border = result ? (result.is_correct ? 'border-green-500' : 'border-de-red') : 'border-stone-200'

  return (
    <div className={`rounded-lg border bg-white p-4 shadow-sm ${border}`}>
      <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-stone-500">
        <span>#{number}</span>
        <span className="rounded bg-de-black px-1.5 py-0.5 text-white">
          {TYPE_LABELS[exercise.exercise_type] ?? exercise.exercise_type}
        </span>
        <span className="normal-case tracking-normal">{TYPE_INSTRUCTIONS[exercise.exercise_type]}</span>
        {locked && <Lock className="ml-auto h-3.5 w-3.5" aria-label="beantwortet" />}
      </div>

      <p className="mb-3 text-lg">{exercise.question_text}</p>

      {isTrueFalse ? (
        // Wahr/Falsch: one click = your answer for this try.
        <div className="flex gap-2">
          {(['wahr', 'falsch'] as const).map((choice) => {
            const chosen = shownAnswer.trim().toLowerCase() === choice
            return (
              <button
                key={choice}
                type="button"
                disabled={submitting || locked}
                aria-pressed={chosen}
                onClick={() => {
                  setAnswer(choice)
                  submit(choice)
                }}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-md border px-4 py-2 font-medium transition ${
                  chosen ? 'border-de-black bg-de-black text-white' : 'border-stone-300 bg-white'
                } ${locked ? (chosen ? '' : 'opacity-40') : 'hover:border-de-black disabled:opacity-50'}`}
              >
                {choice === 'wahr' ? <Check className="h-4 w-4" /> : <X className="h-4 w-4" />}
                {choice === 'wahr' ? 'Wahr' : 'Falsch'}
              </button>
            )
          })}
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex gap-2">
          <input
            value={shownAnswer}
            onChange={(e) => setAnswer(e.target.value)}
            readOnly={locked}
            aria-readonly={locked}
            placeholder="Deine Antwort…"
            autoComplete="off"
            spellCheck={false}
            className={`input min-w-0 flex-1 ${locked ? 'bg-stone-50 text-stone-700' : ''}`}
          />
          {!locked && (
            <button type="submit" disabled={submitting || !answer.trim()} className="btn-primary">
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Prüfen
            </button>
          )}
        </form>
      )}

      {!locked && !error && (
        <p className="mt-1.5 text-xs text-stone-400">Nur ein Versuch pro Durchgang — überlege gut!</p>
      )}
      {error && <p className="mt-2 text-sm text-de-red-dark">{error}</p>}

      {result && (
        <div
          className={`mt-3 flex items-start gap-2 rounded-md p-3 text-sm ${
            result.is_correct ? 'bg-green-50 text-green-800' : 'bg-de-red-soft text-de-red-dark'
          }`}
        >
          {result.is_correct ? (
            <>
              <CheckCircle2 className="h-5 w-5 shrink-0" /> Richtig!
            </>
          ) : (
            <>
              <XCircle className="h-5 w-5 shrink-0" />
              <span>
                Leider falsch. Richtige Antwort:{' '}
                <strong>{isTrueFalse ? (result.correct_answer === 'wahr' ? 'Wahr' : 'Falsch') : result.correct_answer}</strong>
              </span>
            </>
          )}
        </div>
      )}
    </div>
  )
}
