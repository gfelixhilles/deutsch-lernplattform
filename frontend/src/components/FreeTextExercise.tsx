import { useState, type FormEvent } from 'react'
import { CheckCircle2, Loader2, MessageSquareText, PenLine, Sparkles } from 'lucide-react'
import { correctFreeText, errorMessage } from '../api'
import type { FreeTextCorrection } from '../types'

const MAX_CHARS = 5000 // must match backend/main.py

/**
 * Free writing: you write a German paragraph, Gemini corrects it and explains
 * the mistakes in Brazilian Portuguese. Nothing is stored.
 */
export default function FreeTextExercise({ topic }: { topic?: string }) {
  const [text, setText] = useState('')
  const [submittedText, setSubmittedText] = useState('')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<FreeTextCorrection | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!text.trim()) return
    setLoading(true)
    setError(null)
    try {
      setResult(await correctFreeText(text))
      setSubmittedText(text)
    } catch (err) {
      setError(errorMessage(err, 'Could not correct your text. Is the backend running?'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="card overflow-hidden">
      <div className="flex items-center gap-2 border-b border-stone-200 px-4 py-3">
        <PenLine className="h-5 w-5 text-de-red" />
        <h3 className="font-semibold">Freies Schreiben</h3>
        <span className="ml-auto text-xs text-stone-500">Korrektur mit Gemini</span>
      </div>

      <form onSubmit={handleSubmit} className="space-y-2 p-4">
        <label htmlFor="free-text" className="block text-sm text-stone-600">
          Write a few German sentences{topic ? ` using ${topic}` : ''} — e.g. about your weekend. You'll get a corrected
          version, a score and explanations in Portuguese.
        </label>
        <textarea
          id="free-text"
          rows={5}
          maxLength={MAX_CHARS}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Am Wochenende bin ich mit meiner Freundin in den Park gegangen…"
          spellCheck={false}
          className="input resize-y"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs tabular-nums text-stone-500">
            {text.length} / {MAX_CHARS}
          </span>
          <button type="submit" disabled={loading || !text.trim()} className="btn-primary">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {loading ? 'Wird korrigiert …' : 'Korrigieren'}
          </button>
        </div>
        {error && <p className="rounded-md bg-de-red-soft p-3 text-sm text-de-red-dark">{error}</p>}
      </form>

      {result && <CorrectionResult original={submittedText} result={result} />}
    </div>
  )
}

// ---------------------------------------------------------------------------

function scoreStyle(score: number) {
  if (score >= 8) return { label: 'Sehr gut!', bar: 'bg-green-600', text: 'text-green-700' }
  if (score >= 5) return { label: 'Gut — weiter so!', bar: 'bg-de-gold-deep', text: 'text-de-ink' }
  return { label: 'Weiter üben!', bar: 'bg-de-red', text: 'text-de-red-dark' }
}

export function CorrectionResult({ original, result }: { original: string; result: FreeTextCorrection }) {
  const score = Math.max(0, Math.min(10, Math.round(result.score)))
  const style = scoreStyle(score)
  const unchanged = original.trim() === result.corrected_text.trim()

  return (
    <div className="space-y-4 border-t border-stone-200 bg-stone-50 p-4">
      {/* Score */}
      <div className="flex items-center gap-4">
        <div className="text-center">
          <p className={`text-4xl font-bold tabular-nums ${style.text}`}>
            {score}
            <span className="text-lg text-stone-400">/10</span>
          </p>
        </div>
        <div className="flex-1">
          <p className="mb-1.5 font-medium">{style.label}</p>
          <div
            className="h-2.5 overflow-hidden rounded-full bg-stone-200"
            role="meter"
            aria-label="Punktzahl"
            aria-valuemin={0}
            aria-valuemax={10}
            aria-valuenow={score}
          >
            {score > 0 && <div className={`h-full rounded-full ${style.bar}`} style={{ width: `${score * 10}%` }} />}
          </div>
        </div>
      </div>

      {/* Corrected text with the changed words highlighted */}
      <div>
        <h4 className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
          <CheckCircle2 className="h-4 w-4 text-green-600" /> Korrigierte Version
        </h4>
        {unchanged ? (
          <p className="rounded-md border border-green-200 bg-green-50 p-3 text-green-800">
            Keine Fehler gefunden — dein Text ist korrekt!
          </p>
        ) : (
          <>
            <p className="rounded-md border border-stone-200 bg-white p-3 leading-relaxed">
              <WordDiff before={original} after={result.corrected_text} />
            </p>
            <p className="mt-1 text-xs text-stone-500">
              <mark className="rounded bg-green-100 px-1 text-green-900">grün</mark> = korrigiert / ergänzt ·{' '}
              <del className="text-de-red-dark">rot</del> = entfernt
            </p>
          </>
        )}
      </div>

      {/* Feedback in Portuguese */}
      <div>
        <h4 className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
          <MessageSquareText className="h-4 w-4 text-de-black" /> Explicação (Português)
        </h4>
        <div lang="pt-BR" className="whitespace-pre-line rounded-md border border-stone-200 bg-white p-3 text-sm leading-relaxed">
          {result.feedback_pt_br}
        </div>
      </div>
    </div>
  )
}

/**
 * Word-level diff (longest common subsequence): shows the corrected text,
 * with new/changed words highlighted green and removed words struck through red.
 */
function WordDiff({ before, after }: { before: string; after: string }) {
  const a = before.trim().split(/\s+/)
  const b = after.trim().split(/\s+/)
  if (a.length * b.length > 400_000) return <>{after}</> // very long texts: skip the highlighting

  // lcs[i][j] = length of the common subsequence of a[i:] and b[j:]
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }

  const parts: { word: string; kind: 'same' | 'added' | 'removed' }[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      parts.push({ word: b[j], kind: 'same' })
      i++
      j++
    } else if (j < b.length && (i === a.length || lcs[i][j + 1] >= lcs[i + 1][j])) {
      parts.push({ word: b[j++], kind: 'added' })
    } else {
      parts.push({ word: a[i++], kind: 'removed' })
    }
  }

  return (
    <>
      {parts.map((p, k) => (
        <span key={k}>
          {p.kind === 'same' && p.word}
          {p.kind === 'added' && <mark className="rounded bg-green-100 px-0.5 text-green-900">{p.word}</mark>}
          {p.kind === 'removed' && <del className="text-de-red-dark decoration-de-red">{p.word}</del>}{' '}
        </span>
      ))}
    </>
  )
}
