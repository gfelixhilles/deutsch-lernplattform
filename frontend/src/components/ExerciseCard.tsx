import { useMemo, useState, type FormEvent } from 'react'
import { Check, CheckCircle2, Lightbulb, Loader2, Lock, RotateCcw, Send, Sparkles, X, XCircle } from 'lucide-react'
import { errorMessage } from '../api'
import { FREE_WRITING_PASS_SCORE, TYPE_INSTRUCTIONS, TYPE_LABELS } from '../constants'
import type { AttemptResult, Exercise } from '../types'
import { CorrectionResult } from './FreeTextExercise'

interface Props {
  exercise: Exercise
  number: number
  /** The answer already given in the current try. When set, the card is locked. */
  result?: AttemptResult
  /** Saves the answer (the parent knows the current try). */
  onSubmit: (value: string) => Promise<void>
}

/** What every answer widget below gets. */
interface BodyProps {
  exercise: Exercise
  result?: AttemptResult
  locked: boolean
  submitting: boolean
  submit: (value: string) => void
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * One exercise, in any of the five formats (plus "translation" from manual uploads). You get ONE
 * answer per lesson try: after it is submitted the card is locked and shows whether you were
 * right, the right answer and the rule behind it. To answer again, start a new try
 * ("Lektion wiederholen").
 */
export default function ExerciseCard({ exercise, number, result, onSubmit }: Props) {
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

  const type = exercise.exercise_type
  const body: BodyProps = { exercise, result, locked, submitting, submit }
  const border = result ? (result.is_correct ? 'border-green-500' : 'border-de-red') : 'border-stone-200'
  // Schüttelsatz in the old style carries its parts in the question ("→ Gestern / wir / ..."): they become chips.
  const legacyScrambled = type === 'scrambled' && !exercise.scrambled_words?.length
  // Freies Schreiben: "German task — tradução"
  const [task, gloss] =
    type === 'free-writing' ? splitOnce(exercise.question_text, ' — ') : [exercise.question_text, '']

  return (
    <div className={`rounded-lg border bg-white p-4 shadow-sm ${border}`}>
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium uppercase tracking-wide text-stone-500">
        <span>#{number}</span>
        <span className="rounded bg-de-black px-1.5 py-0.5 text-white">{TYPE_LABELS[type] ?? type}</span>
        <span className="normal-case tracking-normal">{TYPE_INSTRUCTIONS[type]}</span>
        {locked && <Lock className="ml-auto h-3.5 w-3.5" aria-label="beantwortet" />}
      </div>

      {type === 'scrambled' ? (
        !legacyScrambled && (
          <p className="mb-3 text-[15px] italic text-stone-600" lang="pt-BR">
            {exercise.question_text}
          </p>
        )
      ) : (
        <>
          <p className={`text-lg ${gloss ? 'mb-1' : 'mb-3'}`} lang="de">
            {task}
          </p>
          {gloss && (
            <p className="mb-3 text-sm text-stone-500" lang="pt-BR">
              {gloss}
            </p>
          )}
        </>
      )}

      {type === 'true-false' ? (
        <TrueFalse {...body} />
      ) : type === 'multiple-choice' && exercise.options?.length ? (
        <MultipleChoice {...body} />
      ) : type === 'scrambled' ? (
        <SentenceBuilder {...body} />
      ) : type === 'free-writing' ? (
        <FreeWriting {...body} />
      ) : (
        <TextAnswer {...body} />
      )}

      {!locked && !error && (
        <p className="mt-1.5 text-xs text-stone-400">Nur ein Versuch pro Durchgang — überlege gut!</p>
      )}
      {error && <p className="mt-2 text-sm text-de-red-dark">{error}</p>}

      {result && type !== 'free-writing' && <Feedback exercise={exercise} result={result} />}
    </div>
  )
}

function splitOnce(text: string, separator: string): [string, string] {
  const at = text.indexOf(separator)
  return at < 0 ? [text, ''] : [text.slice(0, at).trim(), text.slice(at + separator.length).trim()]
}

function CheckButton({ submitting, disabled, label = 'Prüfen' }: { submitting: boolean; disabled: boolean; label?: string }) {
  return (
    <button type="submit" disabled={submitting || disabled} className="btn-primary">
      {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
      {label}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Lückentext (and "translation"): a text input
// ---------------------------------------------------------------------------

function TextAnswer({ result, locked, submitting, submit }: BodyProps) {
  const [answer, setAnswer] = useState(result?.user_answer ?? '')
  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    submit(answer)
  }
  return (
    <form onSubmit={handleSubmit} className="flex gap-2">
      <input
        value={result?.user_answer ?? answer}
        onChange={(e) => setAnswer(e.target.value)}
        readOnly={locked}
        aria-readonly={locked}
        aria-label="Deine Antwort"
        placeholder="Deine Antwort…"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        lang="de"
        className={`input min-w-0 flex-1 ${locked ? 'bg-stone-50 text-stone-700' : ''}`}
      />
      {!locked && <CheckButton submitting={submitting} disabled={!answer.trim()} />}
    </form>
  )
}

// ---------------------------------------------------------------------------
// Richtig / Falsch: one click = your answer for this try
// ---------------------------------------------------------------------------

function TrueFalse({ result, locked, submitting, submit }: BodyProps) {
  const [picked, setPicked] = useState('')
  const shown = result?.user_answer ?? picked
  return (
    <div className="flex gap-2">
      {(['wahr', 'falsch'] as const).map((choice) => {
        const chosen = same(shown, choice)
        const verdict = !result || !chosen ? '' : result.is_correct ? 'border-green-600 bg-green-600' : 'border-de-red bg-de-red'
        return (
          <button
            key={choice}
            type="button"
            disabled={submitting || locked}
            aria-pressed={chosen}
            onClick={() => {
              setPicked(choice)
              submit(choice)
            }}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-md border px-4 py-2.5 font-medium transition ${
              chosen ? `text-white ${verdict || 'border-de-black bg-de-black'}` : 'border-stone-300 bg-white'
            } ${locked ? (chosen ? '' : 'opacity-40') : 'hover:border-de-black disabled:opacity-50'}`}
          >
            {submitting && chosen ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : choice === 'wahr' ? (
              <Check className="h-4 w-4" />
            ) : (
              <X className="h-4 w-4" />
            )}
            {choice === 'wahr' ? 'Richtig' : 'Falsch'}
          </button>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Multiple Choice: option cards A-D; pick one, then "Prüfen"
// ---------------------------------------------------------------------------

function MultipleChoice({ exercise, result, locked, submitting, submit }: BodyProps) {
  const options = exercise.options ?? []
  const [picked, setPicked] = useState('')
  const shown = result?.user_answer ?? picked
  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    submit(picked)
  }
  return (
    <form onSubmit={handleSubmit}>
      <div role="radiogroup" aria-label="Antworten" className="grid gap-2 sm:grid-cols-2">
        {options.map((option, i) => {
          const chosen = same(shown, option)
          const isRight = !!result && same(result.correct_answer, option)
          let look = 'border-stone-300 bg-white hover:border-de-black'
          let badge = 'border-stone-300 text-stone-600'
          if (isRight) {
            look = 'border-green-600 bg-green-50 text-green-900'
            badge = 'border-green-600 bg-green-600 text-white'
          } else if (result && chosen) {
            look = 'border-de-red bg-de-red-soft text-de-red-dark'
            badge = 'border-de-red bg-de-red text-white'
          } else if (result) {
            look = 'border-stone-200 bg-white opacity-50'
          } else if (chosen) {
            look = 'border-de-black bg-de-gold-soft ring-1 ring-de-black'
            badge = 'border-de-black bg-de-black text-white'
          }
          return (
            <button
              key={`${i}-${option}`}
              type="button"
              role="radio"
              aria-checked={chosen}
              disabled={locked || submitting}
              onClick={() => setPicked(option)}
              className={`flex items-center gap-3 rounded-md border px-3 py-2.5 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-de-black ${look}`}
            >
              <span
                aria-hidden
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border font-condensed text-sm font-semibold ${badge}`}
              >
                {'ABCD'[i] ?? i + 1}
              </span>
              <span className="min-w-0 break-words" lang="de">
                {option}
              </span>
            </button>
          )
        })}
      </div>
      {!locked && (
        <div className="mt-3 flex justify-end">
          <CheckButton submitting={submitting} disabled={!picked} />
        </div>
      )}
    </form>
  )
}

// ---------------------------------------------------------------------------
// Schüttelsatz: click the word chips in order to build the sentence
// ---------------------------------------------------------------------------

function SentenceBuilder({ exercise, result, locked, submitting, submit }: BodyProps) {
  // chips: the parts to arrange; `first` marks the part that an old-style exercise fixes at the start.
  const chips = useMemo(() => {
    if (exercise.scrambled_words?.length) return exercise.scrambled_words.map((text) => ({ text, first: false }))
    return exercise.question_text
      .split(' / ')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => ({ text: part.replace(/^→\s*/, ''), first: part.startsWith('→') }))
  }, [exercise])
  const [order, setOrder] = useState<number[]>([]) // indices into chips, in the order they were clicked
  const complete = chips.length > 0 && order.length === chips.length
  const hasMarked = chips.some((c) => c.first)

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (complete) submit(order.map((i) => chips[i].text).join(' '))
  }

  const chipClass =
    'rounded-md border px-2.5 py-1.5 text-[15px] font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-de-black disabled:cursor-not-allowed'

  if (locked) {
    return (
      <p className="rounded-md border border-stone-200 bg-stone-50 px-3 py-2.5 text-lg text-stone-700" lang="de">
        {result?.user_answer}
      </p>
    )
  }
  return (
    <form onSubmit={handleSubmit}>
      <p className="mb-2 text-sm text-stone-600">
        {hasMarked
          ? 'Klicke die Teile in der richtigen Reihenfolge an. Der Satz beginnt mit dem gelb markierten Teil.'
          : 'Klicke die Wörter in der richtigen Reihenfolge an. Der Satz beginnt mit dem großgeschriebenen Satzanfang.'}
      </p>

      {/* Your sentence so far - click a word to take it out again */}
      <div
        aria-label="Dein Satz"
        className="flex min-h-[3.25rem] flex-wrap items-center gap-1.5 rounded-md border-2 border-dashed border-stone-300 bg-stone-50 p-2"
        lang="de"
      >
        {order.length === 0 && <span className="px-1 text-sm text-stone-400">Dein Satz entsteht hier …</span>}
        {order.map((chipIndex, position) => (
          <button
            key={chipIndex}
            type="button"
            disabled={submitting}
            title="Wort wieder entfernen"
            onClick={() => setOrder((o) => o.filter((_, p) => p !== position))}
            className={`${chipClass} border-de-black bg-de-black text-white hover:bg-de-ink`}
          >
            {chips[chipIndex].text}
          </button>
        ))}
      </div>

      {/* The words still to place */}
      <div className="mt-2 flex min-h-[2.75rem] flex-wrap items-center gap-1.5" lang="de">
        {chips.map((chip, i) =>
          order.includes(i) ? null : (
            <button
              key={i}
              type="button"
              disabled={submitting}
              onClick={() => setOrder((o) => [...o, i])}
              className={`${chipClass} ${
                chip.first ? 'border-de-gold-deep bg-de-gold-soft' : 'border-stone-300 bg-white'
              } hover:border-de-black`}
            >
              {chip.text}
            </button>
          ),
        )}
        {complete && <span className="text-sm text-stone-500">Alle Wörter gesetzt — prüfe deinen Satz.</span>}
      </div>

      <div className="mt-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOrder([])}
          disabled={submitting || order.length === 0}
          className="btn-secondary px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RotateCcw className="h-4 w-4" /> Zurücksetzen
        </button>
        <CheckButton submitting={submitting} disabled={!complete} />
      </div>
    </form>
  )
}

// ---------------------------------------------------------------------------
// Freies Schreiben: a textarea, corrected by the Gemini tutor
// ---------------------------------------------------------------------------

const MAX_CHARS = 5000 // must match backend/ai_service.py

function FreeWriting({ exercise, result, locked, submitting, submit }: BodyProps) {
  const [text, setText] = useState(result?.user_answer ?? '')
  const words = text.trim() ? text.trim().split(/\s+/).length : 0
  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    submit(text)
  }

  if (locked && result) {
    const score = result.correction ? Math.round(result.correction.score) : null
    return (
      <div className="overflow-hidden rounded-md border border-stone-200">
        <p
          className={`flex items-start gap-2 px-4 py-2.5 text-sm font-medium ${
            result.is_correct ? 'bg-green-50 text-green-800' : 'bg-de-red-soft text-de-red-dark'
          }`}
        >
          {result.is_correct ? <CheckCircle2 className="h-5 w-5 shrink-0" /> : <XCircle className="h-5 w-5 shrink-0" />}
          <span>
            {result.is_correct
              ? `Bestanden${score !== null ? ` mit ${score}/10` : ''} — diese Übung zählt als richtig.`
              : `Noch nicht bestanden${score !== null ? ` (${score}/10)` : ''} — ab ${FREE_WRITING_PASS_SCORE}/10 zählt die Übung als richtig.`}
          </span>
        </p>
        {result.correction ? (
          <CorrectionResult original={result.user_answer} result={result.correction} />
        ) : (
          <p className="whitespace-pre-line border-t border-stone-200 bg-stone-50 p-4" lang="de">
            {result.user_answer}
          </p>
        )}
        {(result.correct_answer || result.explanation_pt_br) && (
          <details className="border-t border-stone-200 bg-white px-4 py-3 text-sm">
            <summary className="cursor-pointer font-semibold">Musterlösung ansehen</summary>
            {result.correct_answer && (
              <p className="mt-2 whitespace-pre-line leading-relaxed" lang="de">
                {result.correct_answer}
              </p>
            )}
            {result.explanation_pt_br && (
              <p className="mt-2 text-stone-600" lang="pt-BR">
                {result.explanation_pt_br}
              </p>
            )}
          </details>
        )}
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <textarea
        rows={6}
        maxLength={MAX_CHARS}
        value={text}
        onChange={(e) => setText(e.target.value)}
        readOnly={submitting}
        aria-label={`Dein Text: ${exercise.question_text}`}
        placeholder="Schreibe hier deinen Text auf Deutsch …"
        spellCheck={false}
        lang="de"
        className="input resize-y leading-relaxed"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs tabular-nums text-stone-500">
          {words} {words === 1 ? 'Wort' : 'Wörter'} · bestanden ab {FREE_WRITING_PASS_SCORE}/10
        </span>
        <button type="submit" disabled={submitting || !text.trim()} className="btn-primary">
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {submitting ? 'Der KI-Tutor korrigiert …' : 'Abschicken & korrigieren'}
        </button>
      </div>
    </form>
  )
}

// ---------------------------------------------------------------------------
// Instant feedback: right / wrong, the right answer and the rule behind it
// ---------------------------------------------------------------------------

function Feedback({ exercise, result }: { exercise: Exercise; result: AttemptResult }) {
  const rightAnswer =
    exercise.exercise_type === 'true-false'
      ? result.correct_answer === 'wahr'
        ? 'Richtig'
        : 'Falsch'
      : result.correct_answer
  return (
    <div
      role="status"
      className={`mt-3 rounded-md p-3 text-sm ${
        result.is_correct ? 'bg-green-50 text-green-800' : 'bg-de-red-soft text-de-red-dark'
      }`}
    >
      <p className="flex items-start gap-2">
        {result.is_correct ? (
          <>
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            <span>
              Richtig!
              {exercise.exercise_type === 'scrambled' && (
                <>
                  {' '}
                  <strong lang="de">{result.correct_answer}</strong>
                </>
              )}
            </span>
          </>
        ) : (
          <>
            <XCircle className="h-5 w-5 shrink-0" />
            <span>
              Leider falsch. Richtige Antwort: <strong lang="de">{rightAnswer}</strong>
            </span>
          </>
        )}
      </p>
      {result.explanation_pt_br && (
        <p className="mt-2 flex items-start gap-2 border-t border-current/15 pt-2 text-stone-700" lang="pt-BR">
          <Lightbulb className="h-5 w-5 shrink-0 text-de-gold-deep" aria-hidden />
          <span>
            <span className="font-semibold">Regra:</span> {result.explanation_pt_br}
          </span>
        </p>
      )}
    </div>
  )
}
