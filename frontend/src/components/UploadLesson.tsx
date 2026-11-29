import { useRef, useState, type DragEvent, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, FileText, Loader2, Plus, RefreshCw, Sparkles, Trash2, Upload, Wand2, X } from 'lucide-react'
import { createLesson, errorMessage, generateFromPdf, type GeneratorSource } from '../api'
import { EXERCISE_TYPES, LEVELS, TYPE_LABELS } from '../constants'
import { formatBytes } from '../format'
import type { ExerciseDraft, ExerciseType } from '../types'

const MAX_PDF_BYTES = 50 * 1024 * 1024 // must match backend/main.py
const COUNTS = [5, 10, 15, 20]

// Each row gets a stable key so React doesn't mix up inputs when a row is removed.
// `source` marks generated rows: 'local' = free rule-based generator, 'ai' = Claude.
// Generated rows get a badge and are replaced when you generate again; your own rows are kept.
type Row = ExerciseDraft & { key: number; source?: GeneratorSource }
let nextKey = 1
const emptyRow = (type: ExerciseType = 'gap-fill'): Row => ({
  key: nextKey++,
  exercise_type: type,
  question_text: '',
  correct_answer: '',
})
const isFilled = (r: Row) => r.question_text.trim() !== '' || r.correct_answer.trim() !== ''

type GenStatus = 'idle' | 'running' | 'done' | 'error'

export default function UploadLesson() {
  const navigate = useNavigate()
  const fileInput = useRef<HTMLInputElement>(null)

  const [title, setTitle] = useState('')
  const [topic, setTopic] = useState('')
  const [level, setLevel] = useState<string>('A2')
  const [pdf, setPdf] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const [rows, setRows] = useState<Row[]>([emptyRow()])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Exercise generation: free & automatic on PDF upload, Claude only when you click.
  const [genStatus, setGenStatus] = useState<GenStatus>('idle')
  const [genSource, setGenSource] = useState<GeneratorSource>('local')
  const [genMessage, setGenMessage] = useState<string | null>(null)
  const [count, setCount] = useState(10)
  const levelTouched = useRef(false) // once you pick a level yourself, it is never overridden
  const genRequest = useRef(0) // ignores answers that arrive after the PDF was removed/replaced

  async function generate(source: GeneratorSource, file: File) {
    const requestId = ++genRequest.current
    setGenStatus('running')
    setGenSource(source)
    setGenMessage(null)
    try {
      const draft = await generateFromPdf(source, file, count, levelTouched.current ? level : undefined)
      if (requestId !== genRequest.current) return

      // Only fill fields you haven't filled yourself (and only with something that was detected).
      if (draft.title) setTitle((t) => (t.trim() ? t : draft.title))
      if (draft.grammar_topic) setTopic((t) => (t.trim() ? t : draft.grammar_topic))
      if (!levelTouched.current && draft.level && (LEVELS as readonly string[]).includes(draft.level)) {
        setLevel(draft.level)
      }

      // Keep your own exercises; replace earlier generated ones with the new set.
      const generated: Row[] = draft.exercises.map((ex) => ({ ...ex, key: nextKey++, source }))
      setRows((rs) => {
        const all = [...rs.filter((r) => !r.source && isFilled(r)), ...generated]
        return all.length ? all : [emptyRow()]
      })

      setGenStatus('done')
      setGenMessage(
        source === 'ai'
          ? `Claude hat ${generated.length} Übungen erstellt. Bitte unten prüfen und bei Bedarf anpassen.`
          : `${generated.length} Lückentexte aus dem PDF-Text erstellt (kostenlos, ohne KI). Bitte prüfen — oder mit Claude verbessern.`,
      )
    } catch (err) {
      if (requestId !== genRequest.current) return
      setGenStatus('error')
      setGenMessage(errorMessage(err, 'Could not analyse the PDF. Is the backend running?'))
    }
  }

  function requestGenerate(source: GeneratorSource) {
    if (!pdf) return
    // Claude's exercises cost tokens - don't throw them away without asking.
    if (rows.some((r) => r.source === 'ai') && !window.confirm('Replace the exercises Claude generated with a new set?')) {
      return
    }
    generate(source, pdf)
  }

  function removePdf() {
    genRequest.current++ // forget any analysis still running
    setPdf(null)
    setGenStatus('idle')
    setGenMessage(null)
  }

  function pickFile(file: File | undefined) {
    if (!file) return
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setError('Please choose a PDF file.')
      return
    }
    if (file.size > MAX_PDF_BYTES) {
      setError('The PDF is larger than 50 MB.')
      return
    }
    setError(null)
    setPdf(file)
    generate('local', file) // free generator runs automatically; Claude only on click
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    pickFile(e.dataTransfer.files[0])
  }

  function updateRow(key: number, patch: Partial<ExerciseDraft>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)

    // Ignore completely empty rows; half-filled rows are an error.
    const filled = rows.filter((r) => r.question_text.trim() || r.correct_answer.trim())
    const incomplete = filled.findIndex((r) => !r.question_text.trim() || !r.correct_answer.trim())
    if (incomplete !== -1) {
      setError(`Exercise ${rows.indexOf(filled[incomplete]) + 1} needs both a question and an answer.`)
      return
    }

    setSaving(true)
    try {
      const lesson = await createLesson({
        title,
        grammar_topic: topic,
        level,
        pdf,
        exercises: filled.map(({ exercise_type, question_text, correct_answer }) => ({
          exercise_type,
          question_text,
          correct_answer,
        })),
      })
      navigate(`/lessons/${lesson.id}`)
    } catch (err) {
      setError(errorMessage(err, 'Upload failed. Is the backend running?'))
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8">
      <h1 className="text-2xl font-bold">Neue Lektion hochladen</h1>
      <p className="mb-6 mt-1 text-stone-600">
        Add a PDF — gap-fill exercises are created from its text automatically and for free. Want better, more varied
        exercises? Click “Mit Claude verbessern”. Review everything, then save.
      </p>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Lesson details */}
        <section className="card space-y-4 border-t-4 border-t-de-black p-5">
          <h2 className="font-semibold">1 · Lektion</h2>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Titel</span>
            <input
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Lektion 2: Der Dativ"
              className="input"
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Grammatikthema</span>
              <input
                required
                maxLength={200}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Dativ – Präpositionen"
                className="input"
              />
            </label>
            <fieldset>
              <legend className="mb-1 block text-sm font-medium">Niveau</legend>
              <div className="flex gap-1">
                {LEVELS.map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => {
                      levelTouched.current = true
                      setLevel(l)
                    }}
                    aria-pressed={level === l}
                    className={`rounded-md border px-2.5 py-2 text-sm font-semibold transition ${
                      level === l
                        ? 'border-de-black bg-de-gold text-de-black'
                        : 'border-stone-300 bg-white text-stone-600 hover:border-de-black'
                    }`}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
        </section>

        {/* PDF */}
        <section className="card space-y-3 border-t-4 border-t-de-red p-5">
          <h2 className="font-semibold">
            2 · PDF <span className="font-normal text-stone-500">(optional)</span>
          </h2>
          {pdf ? (
            <div className="flex items-center gap-3 rounded-md border border-stone-200 bg-stone-50 p-3">
              <FileText className="h-8 w-8 shrink-0 text-de-red" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{pdf.name}</p>
                <p className="text-sm text-stone-500">{formatBytes(pdf.size)}</p>
              </div>
              <button
                type="button"
                onClick={removePdf}
                className="rounded p-1 text-stone-500 hover:bg-stone-200 hover:text-de-ink"
                aria-label="Remove PDF"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          ) : (
            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInput.current?.click()}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current?.click()}
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed p-8 text-center transition focus:outline-none focus-visible:ring-2 focus-visible:ring-de-gold ${
                dragging ? 'border-de-red bg-de-red-soft' : 'border-stone-300 hover:border-de-black hover:bg-stone-50'
              }`}
            >
              <Upload className="h-8 w-8 text-de-red" />
              <p className="font-medium">Drop a PDF here or click to choose</p>
              <p className="text-sm text-stone-500">Max. 50 MB</p>
            </div>
          )}

          {pdf && (
            <GeneratorPanel
              status={genStatus}
              source={genSource}
              message={genMessage}
              count={count}
              onCountChange={setCount}
              onLocal={() => requestGenerate('local')}
              onAi={() => requestGenerate('ai')}
            />
          )}

          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              pickFile(e.target.files?.[0])
              e.target.value = '' // allow choosing the same file again
            }}
          />
        </section>

        {/* Exercises */}
        <section className="card space-y-4 border-t-4 border-t-de-gold p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">3 · Übungen</h2>
            <span className="text-sm text-stone-500">Use ___ to mark the gap in a Lückentext</span>
          </div>

          <ol className="space-y-3">
            {rows.map((row, i) => (
              <li key={row.key} className="rounded-md border border-stone-200 p-3">
                <div className="mb-2 flex items-center gap-2">
                  <span className="text-sm font-semibold text-stone-500">#{i + 1}</span>
                  {row.source === 'ai' && (
                    <span
                      className="inline-flex items-center gap-1 rounded bg-de-gold-soft px-1.5 py-0.5 text-xs font-medium text-de-ink"
                      title="Generated by Claude from the PDF — please check it"
                    >
                      <Sparkles className="h-3 w-3" /> KI
                    </span>
                  )}
                  {row.source === 'local' && (
                    <span
                      className="inline-flex items-center gap-1 rounded bg-stone-100 px-1.5 py-0.5 text-xs font-medium text-stone-600"
                      title="Created automatically from the PDF text — please check it"
                    >
                      <Wand2 className="h-3 w-3" /> Auto
                    </span>
                  )}
                  <select
                    value={row.exercise_type}
                    onChange={(e) => updateRow(row.key, { exercise_type: e.target.value as ExerciseType })}
                    className="rounded-md border border-stone-300 bg-white px-2 py-1 text-sm focus:border-de-black focus:outline-none focus:ring-2 focus:ring-de-gold"
                  >
                    {EXERCISE_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setRows((rs) => (rs.length === 1 ? [emptyRow()] : rs.filter((r) => r.key !== row.key)))}
                    className="ml-auto rounded p-1 text-stone-400 hover:bg-de-red-soft hover:text-de-red"
                    aria-label={`Remove exercise ${i + 1}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="grid items-start gap-2 sm:grid-cols-[3fr_2fr]">
                  <textarea
                    rows={2}
                    value={row.question_text}
                    onChange={(e) => updateRow(row.key, { question_text: e.target.value })}
                    placeholder={({ 'gap-fill': 'Ich fahre mit ___ Bus. (der)', translation: 'I am going home.', 'true-false': 'Nach „mit“ steht immer der Dativ.', scrambled: '→ Gestern / wir / marschierten' } as Record<string, string>)[row.exercise_type]}
                    aria-label={`Question ${i + 1}`}
                    className="input resize-y"
                  />
                  <input
                    value={row.correct_answer}
                    onChange={(e) => updateRow(row.key, { correct_answer: e.target.value })}
                    placeholder={({ 'gap-fill': 'dem', translation: 'Ich gehe nach Hause.', 'true-false': 'wahr oder falsch', scrambled: 'Gestern marschierten wir.' } as Record<string, string>)[row.exercise_type]}
                    aria-label={`Correct answer ${i + 1}`}
                    className="input"
                  />
                </div>
              </li>
            ))}
          </ol>

          <button
            type="button"
            onClick={() => setRows((rs) => [...rs, emptyRow(rs[rs.length - 1]?.exercise_type)])}
            className="btn-secondary w-full border-dashed"
          >
            <Plus className="h-4 w-4" /> Übung hinzufügen
          </button>
        </section>

        {error && <p className="rounded-md bg-de-red-soft p-3 text-sm text-de-red-dark">{error}</p>}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => navigate(-1)} className="btn-secondary">
            Abbrechen
          </button>
          <button type="submit" disabled={saving || genStatus === 'running'} className="btn-primary">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            Lektion speichern
          </button>
        </div>
      </form>
    </div>
  )
}

/** Status of exercise generation, shown under the chosen PDF. */
function GeneratorPanel(props: {
  status: GenStatus
  source: GeneratorSource
  message: string | null
  count: number
  onCountChange: (n: number) => void
  onLocal: () => void
  onAi: () => void
}) {
  const { status, source, message, count, onCountChange, onLocal, onAi } = props

  if (status === 'running') {
    return (
      <div className="flex items-start gap-3 rounded-md border border-de-gold bg-de-gold-soft p-3 text-sm" role="status">
        <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
        <div>
          {source === 'ai' ? (
            <>
              <p className="font-medium">Claude liest die PDF und erstellt Übungen …</p>
              <p className="text-stone-600">This can take up to a minute. You can keep editing the form meanwhile.</p>
            </>
          ) : (
            <p className="font-medium">Übungen werden aus dem PDF-Text erstellt …</p>
          )}
        </div>
      </div>
    )
  }

  const tone =
    status === 'error'
      ? 'border-de-red/40 bg-de-red-soft text-de-red-dark'
      : status === 'done' && source === 'ai'
        ? 'border-de-gold bg-de-gold-soft'
        : 'border-stone-200 bg-stone-50'

  return (
    <div className={`space-y-3 rounded-md border p-3 text-sm ${tone}`} role="status">
      <div className="flex items-start gap-2">
        {status === 'error' ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        ) : source === 'ai' && status === 'done' ? (
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-de-gold-deep" />
        ) : (
          <Wand2 className="mt-0.5 h-4 w-4 shrink-0 text-stone-500" />
        )}
        <p className="min-w-0 flex-1">{message ?? 'Create exercises from this PDF.'}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-stone-600">
          Anzahl
          <select
            value={count}
            onChange={(e) => onCountChange(Number(e.target.value))}
            className="rounded-md border border-stone-300 bg-white px-1.5 py-1 text-sm text-de-ink focus:border-de-black focus:outline-none focus:ring-2 focus:ring-de-gold"
          >
            {COUNTS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={onLocal} className="btn-secondary px-3 py-1 text-sm" title="Free, no AI">
          <RefreshCw className="h-3.5 w-3.5" /> Neu erstellen
        </button>
        <button
          type="button"
          onClick={onAi}
          className="inline-flex items-center gap-1.5 rounded-md bg-de-black px-3 py-1 text-sm font-medium text-white transition hover:bg-de-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-de-gold"
        >
          <Sparkles className="h-3.5 w-3.5 text-de-gold" /> Mit Claude verbessern
        </button>
        <span className="text-xs text-stone-500">uses API tokens (Haiku, usually under 1 cent)</span>
      </div>
    </div>
  )
}
