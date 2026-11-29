import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Check, CheckCircle2, Eye, Loader2, PartyPopper, X } from 'lucide-react'
import { errorMessage, fetchSrsDue, reviewCard } from '../api'
import { GENDER_BADGE } from '../constants'
import { relativeTime } from '../format'
import type { ReviewCard, SrsRating, SrsStats } from '../types'

/** The four SM-2 buttons. */
const RATINGS: { rating: SrsRating; label: string; cls: string }[] = [
  { rating: 1, label: 'Errei', cls: 'border-de-red/50 text-de-red-dark hover:border-de-red hover:bg-de-red-soft' },
  { rating: 2, label: 'Difícil', cls: 'border-de-line text-de-ink hover:border-de-black' },
  { rating: 3, label: 'Bom', cls: 'border-de-black bg-de-black text-white hover:bg-black' },
  { rating: 4, label: 'Fácil', cls: 'border-green-600/50 text-green-800 hover:border-green-700 hover:bg-green-50' },
]

/** 1 -> "1d", 45 -> "2 meses", 400 -> "1,1 anos" */
export function formatInterval(days: number): string {
  if (days < 30) return `${days}d`
  if (days < 365) {
    const months = Math.round(days / 30)
    return `${months} ${months === 1 ? 'mês' : 'meses'}`
  }
  return `${(days / 365).toFixed(1).replace('.', ',')} anos`
}

function normalize(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[.!?;,]+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

type Verdict = 'correct' | 'missing-article' | 'wrong'

/** Compare the typed answer with the card's answer key. */
function judge(card: ReviewCard, typed: string): Verdict | null {
  if (!typed.trim()) return null
  const given = normalize(typed)
  const key = normalize(card.answer_key)
  if (given === key) return 'correct'
  const article = key.match(/^(der|die|das) (.+)$/u)
  if (article && given === article[2]) return 'missing-article'
  return 'wrong'
}

function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
}

/**
 * Daily flashcard review (spaced repetition, SM-2). Active recall: type the answer, reveal,
 * then rate yourself. Keyboard: Enter / Space reveal, 1-4 rate.
 * Cards rated "Errei" come back once more at the end of the session.
 */
export default function ReviewSessionView() {
  const [queue, setQueue] = useState<ReviewCard[] | null>(null)
  const [position, setPosition] = useState(0)
  const [stats, setStats] = useState<SrsStats | null>(null)
  const [revealed, setRevealed] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tally, setTally] = useState<Record<SrsRating, number>>({ 1: 0, 2: 0, 3: 0, 4: 0 })
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetchSrsDue()
      .then(({ cards, ...rest }) => {
        setQueue(cards)
        setStats(rest)
      })
      .catch((err) => setError(errorMessage(err, 'Não foi possível carregar as revisões. O backend está rodando?')))
  }, [])

  const card = queue?.[position] ?? null

  // A fresh card: empty input, focused.
  useEffect(() => {
    setRevealed(false)
    setTyped('')
    inputRef.current?.focus()
  }, [card?.id, position])

  const reveal = useCallback(() => {
    if (card && !revealed) setRevealed(true)
  }, [card, revealed])

  const rate = useCallback(
    async (rating: SrsRating) => {
      if (!card || !revealed || busy) return
      setBusy(true)
      setError(null)
      try {
        const result = await reviewCard(card.id, rating)
        setStats(result.stats)
        setTally((t) => ({ ...t, [rating]: t[rating] + 1 }))
        // "Errei": one more look at the end of this session (it is also due again tomorrow).
        if (rating === 1) setQueue((q) => (q ? [...q, result.card] : q))
        setPosition((p) => p + 1)
      } catch (err) {
        setError(errorMessage(err, 'Não foi possível salvar a avaliação. Tente de novo.'))
      } finally {
        setBusy(false)
      }
    },
    [card, revealed, busy],
  )

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      if (!revealed) {
        if (e.key === 'Enter' || (e.key === ' ' && !isTypingTarget(e.target))) {
          e.preventDefault()
          reveal()
        }
        return
      }
      if (['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault()
        void rate(Number(e.key) as SrsRating)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [revealed, reveal, rate])

  if (error && !queue) return <p className="m-8 rounded-md bg-de-red-soft p-4 text-de-red-dark">{error}</p>
  if (!queue || !stats) {
    return (
      <div className="flex items-center gap-2 p-8 text-de-slate">
        <Loader2 className="h-4 w-4 animate-spin" /> Carregando revisões…
      </div>
    )
  }

  const reviewed = tally[1] + tally[2] + tally[3] + tally[4]

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="mb-6 flex items-center justify-between gap-4">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-medium text-de-slate hover:text-de-ink">
          <ArrowLeft className="h-4 w-4" /> Übersicht
        </Link>
        {card && (
          <span className="text-sm tabular-nums text-de-slate">
            {position + 1} / {queue.length}
          </span>
        )}
      </div>

      {card && (
        <div className="mb-6 h-1.5 overflow-hidden rounded-full bg-de-line" aria-hidden>
          <div
            className="h-full rounded-full bg-de-gold-deep transition-[width]"
            style={{ width: `${(position / queue.length) * 100}%` }}
          />
        </div>
      )}

      {!card ? (
        <SessionEnd started={queue.length > 0} reviewed={reviewed} tally={tally} stats={stats} />
      ) : (
        <article className="card overflow-hidden">
          <header className="flex items-center justify-between gap-3 border-b border-de-line px-5 py-3 sm:px-6">
            <span
              className={`rounded-full px-2 py-0.5 font-condensed text-xs font-semibold uppercase tracking-wide ${
                card.card_type === 'vocabulary' ? 'bg-de-gold-soft text-de-ink' : 'bg-de-paper text-de-slate ring-1 ring-de-line'
              }`}
            >
              {card.card_type === 'vocabulary' ? 'Vokabel' : 'Grammatik'}
            </span>
            <span className="truncate text-xs text-de-slate">{card.lesson_title}</span>
          </header>

          <div className="space-y-6 p-5 sm:p-8">
            <FrontPrompt text={card.front_prompt} />

            <form
              onSubmit={(e) => {
                e.preventDefault()
                reveal()
              }}
            >
              <label htmlFor="srs-answer" className="mb-1.5 block text-sm font-medium text-de-slate">
                Sua resposta <span className="font-normal">(opcional — escreva antes de ver)</span>
              </label>
              <input
                id="srs-answer"
                ref={inputRef}
                className="input text-lg"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                readOnly={revealed}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                lang="de"
                placeholder={card.card_type === 'vocabulary' ? 'z. B. der Mönch' : 'Deutsch…'}
              />
            </form>

            {!revealed ? (
              <button type="button" className="btn-primary w-full py-3" onClick={reveal}>
                <Eye className="h-4 w-4" /> Mostrar Resposta
                <kbd className="ml-2 rounded border border-white/30 px-1.5 text-xs font-normal opacity-80">Enter</kbd>
              </button>
            ) : (
              <>
                <TypedVerdict verdict={judge(card, typed)} />
                <BackAnswer text={card.back_answer} />

                <div>
                  <p className="mb-2 text-center text-sm text-de-slate">Como foi? (próxima revisão)</p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {RATINGS.map(({ rating, label, cls }) => (
                      <button
                        key={rating}
                        type="button"
                        disabled={busy}
                        onClick={() => void rate(rating)}
                        className={`flex flex-col items-center rounded-md border px-3 py-2.5 font-medium transition-colors disabled:opacity-50 ${cls}`}
                      >
                        <span>
                          {label} ({formatInterval(card.interval_preview[String(rating)] ?? 1)})
                        </span>
                        <kbd className="mt-0.5 text-xs font-normal opacity-60">{rating}</kbd>
                      </button>
                    ))}
                  </div>
                  {error && <p className="mt-3 text-sm text-de-red-dark">{error}</p>}
                </div>
              </>
            )}
          </div>
        </article>
      )}

      {card && (
        <p className="mt-4 text-center text-xs text-de-slate">
          Atalhos: <kbd>Enter</kbd>/<kbd>Espaço</kbd> mostra a resposta · <kbd>1</kbd>–<kbd>4</kbd> avalia
        </p>
      )}
    </div>
  )
}

/** First line = the prompt; lines ending in ":" are an instruction above it; the rest are hints. */
function FrontPrompt({ text }: { text: string }) {
  const lines = text.split('\n').filter((l) => l.trim())
  const hasLabel = lines.length > 1 && lines[0].trim().endsWith(':')
  const label = hasLabel ? lines[0] : null
  const main = hasLabel ? lines[1] : lines[0]
  const hints = lines.slice(hasLabel ? 2 : 1)
  return (
    <div>
      {label && <p className="mb-1 font-condensed text-sm font-semibold text-de-slate">{label}</p>}
      <p className="text-2xl font-semibold leading-snug tracking-tight sm:text-[1.75rem]">{main}</p>
      {hints.map((h) => (
        <p key={h} className="mt-2 text-sm text-de-slate">
          {h}
        </p>
      ))}
    </div>
  )
}

/** First line = the answer (with a gender badge), then an example sentence and/or "Regra: …". */
function BackAnswer({ text }: { text: string }) {
  const [first, ...rest] = text.split('\n').filter((l) => l.trim())
  const [headword, ...extras] = first.split(' · ')
  const gendered = headword.match(/^(der|die|das)\s+(.+)$/u)
  return (
    <div className="rounded-lg border border-de-line bg-de-paper p-4 sm:p-5">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xl font-semibold">
        {gendered ? (
          <>
            <span
              className={`rounded px-1.5 font-condensed text-base font-semibold ring-1 ${GENDER_BADGE[gendered[1] as 'der' | 'die' | 'das']}`}
            >
              {gendered[1]}
            </span>
            <span lang="de">{gendered[2]}</span>
          </>
        ) : (
          <span lang="de">{headword}</span>
        )}
        {extras.map((x) => (
          <span key={x} className="text-base font-normal text-de-slate">
            · {x}
          </span>
        ))}
      </p>
      {rest.map((line) =>
        line.startsWith('Regra:') ? (
          <p key={line} className="mt-3 border-l-2 border-de-gold-deep pl-3 text-sm text-de-ink">
            <span className="font-semibold">Regra:</span> {line.slice('Regra:'.length).trim()}
          </p>
        ) : (
          <p key={line} lang="de" className="mt-2 italic text-de-ink">
            {line}
          </p>
        ),
      )}
    </div>
  )
}

function TypedVerdict({ verdict }: { verdict: Verdict | null }) {
  if (verdict === null) return null
  if (verdict === 'correct') {
    return (
      <p className="flex items-center gap-2 text-sm font-medium text-green-700">
        <Check className="h-4 w-4" /> Você acertou!
      </p>
    )
  }
  if (verdict === 'missing-article') {
    return (
      <p className="flex items-center gap-2 text-sm font-medium text-de-gold-deep">
        <Check className="h-4 w-4" /> Palavra certa — mas faltou o artigo.
      </p>
    )
  }
  return (
    <p className="flex items-center gap-2 text-sm font-medium text-de-red-dark">
      <X className="h-4 w-4" /> Não confere — compare com a resposta abaixo.
    </p>
  )
}

function SessionEnd(props: { started: boolean; reviewed: number; tally: Record<SrsRating, number>; stats: SrsStats }) {
  const { started, reviewed, tally, stats } = props
  return (
    <section className="card p-6 text-center sm:p-10">
      {started ? (
        <PartyPopper className="mx-auto h-10 w-10 text-de-gold-deep" />
      ) : (
        <CheckCircle2 className="mx-auto h-10 w-10 text-green-600" />
      )}
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">
        {started ? 'Sessão concluída!' : 'Nenhuma revisão para hoje'}
      </h1>
      <p className="mx-auto mt-2 max-w-md text-de-slate">
        {started
          ? `${reviewed} ${reviewed === 1 ? 'cartão revisado' : 'cartões revisados'}.`
          : 'Seu baralho está em dia.'}{' '}
        {stats.next_due_at && `Próxima revisão ${relativeTime(stats.next_due_at, 'pt')}.`}
      </p>

      {started && (
        <dl className="mx-auto mt-6 grid max-w-md grid-cols-4 gap-2 text-sm">
          {RATINGS.map(({ rating, label }) => (
            <div key={rating} className="rounded-md bg-de-paper py-2">
              <dt className="text-de-slate">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums">{tally[rating]}</dd>
            </div>
          ))}
        </dl>
      )}

      <p className="mt-6 text-sm text-de-slate">
        {stats.total_cards} cartões no baralho · {stats.mastered_count} consolidados (&gt; 21 dias)
      </p>
      <Link to="/" className="btn-primary mt-6">
        Zur Übersicht
      </Link>
    </section>
  )
}
