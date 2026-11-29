import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Layers,
  Lightbulb,
  Loader2,
  PartyPopper,
  PlayCircle,
  RotateCcw,
  Upload,
  XCircle,
} from 'lucide-react'
import { errorMessage, fetchSrsDue, fetchStats } from '../api'
import { TYPE_LABELS } from '../constants'
import { pct, relativeTime } from '../format'
import type { LessonStatus, SrsStats, Stats, TopicFocus, TrialSummary } from '../types'
import ActivityChart from './charts/ActivityChart'
import MeterBar from './charts/MeterBar'

export default function ProgressDashboard() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetchStats()
      .then(setStats)
      .catch((err) => setError(errorMessage(err, 'Could not load statistics. Is the backend running on port 8000?')))
  }, [])

  if (error) return <p className="m-8 rounded-md bg-de-red-soft p-4 text-de-red-dark">{error}</p>
  if (!stats) {
    return (
      <div className="flex items-center gap-2 p-8 text-de-slate">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    )
  }

  const { totals, streak } = stats
  // "Continue" = a lesson with mistakes first, else the first one that isn't perfect yet.
  const nextLesson =
    stats.lessons.find((l) => l.status === 'needs-retry') ??
    stats.lessons.find((l) => l.exercise_count > 0 && l.status !== 'perfect')

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-10 sm:px-6 sm:py-14">
      {/* Spaced repetition: today's flashcards */}
      <SrsBanner />

      {/* Hero */}
      <section>
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-[2rem] font-semibold leading-[1.1] tracking-tight sm:text-[2.5rem]">Dein Lernfortschritt</h1>
            <p className="mt-2 max-w-xl text-lg text-de-slate">
              {totals.attempts === 0
                ? 'Noch keine Antworten — fang mit deiner ersten Lektion an!'
                : streak.current_days > 0
                  ? `Du lernst seit ${streak.current_days} ${streak.current_days === 1 ? 'Tag' : 'Tagen'} am Stück. Weiter so!`
                  : `Zuletzt gelernt ${relativeTime(streak.last_activity)}. Zeit für eine neue Runde!`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {nextLesson && (
              <Link to={`/lessons/${nextLesson.id}`} className="btn-primary">
                {nextLesson.status === 'needs-retry' ? <RotateCcw className="h-4 w-4" /> : <PlayCircle className="h-4 w-4" />}
                {nextLesson.status === 'needs-retry' ? 'Fehler wiederholen' : 'Weiterlernen'}
              </Link>
            )}
            <Link to="/upload" className="btn-secondary">
              <Upload className="h-4 w-4" /> Lektion hochladen
            </Link>
          </div>
        </div>
      </section>

      {/* Headline numbers */}
      <section className="!mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-de-line bg-de-line lg:grid-cols-4">
        <StatTile
          label="Genauigkeit"
          value={pct(totals.accuracy)}
          sub={`${totals.correct_attempts} von ${totals.attempts} Antworten richtig`}
        />
        <StatTile
          label="Lernserie"
          value={`${streak.current_days} ${streak.current_days === 1 ? 'Tag' : 'Tage'}`}
          sub={`Rekord: ${streak.longest_days} · ${streak.active_days} Lerntage insgesamt`}
        />
        <StatTile
          label="Gemeisterte Übungen"
          value={`${totals.exercises_mastered} / ${totals.exercises}`}
          sub={`${totals.exercises_attempted} schon bearbeitet`}
        />
        <StatTile
          label="Abgeschlossene Lektionen"
          value={`${totals.lessons_completed} / ${totals.lessons}`}
          sub={
            totals.lessons_to_retry > 0
              ? `fehlerfrei · ${totals.lessons_to_retry} zum Wiederholen`
              : 'letzter Durchgang fehlerfrei'
          }
        />
      </section>

      {/* Topics to improve */}
      {totals.attempts > 0 && (
        <div className="!mt-12">
          <FocusTopics topics={stats.focus_topics} />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Activity chart */}
        <Panel title="Aktivität" subtitle="Beantwortete Übungen pro Tag · letzte 30 Tage" className="lg:col-span-2">
          <ActivityChart data={stats.activity} />
        </Panel>

        {/* Accuracy breakdowns */}
        <Panel title="Genauigkeit" subtitle="Anteil richtiger Antworten">
          <h3 className="mb-2.5 font-condensed text-sm font-semibold text-de-slate">Nach Niveau</h3>
          <Breakdown rows={stats.by_level} labelFor={(k) => k} />
          <h3 className="mb-2.5 mt-6 font-condensed text-sm font-semibold text-de-slate">Nach Übungstyp</h3>
          <Breakdown rows={stats.by_type} labelFor={(k) => TYPE_LABELS[k] ?? k} />
        </Panel>
      </div>

      {/* Per-lesson progress */}
      <Panel title="Lektionen" subtitle="Gemeisterte Übungen pro Lektion">
        {stats.lessons.length === 0 ? (
          <p className="text-de-slate">
            Noch keine Lektionen. <Link to="/upload" className="font-medium text-de-ink underline underline-offset-2">Lade deine erste hoch.</Link>
          </p>
        ) : (
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="font-condensed text-de-slate">
                <tr>
                  <th className="px-2 pb-3 font-medium">Lektion</th>
                  <th className="px-2 pb-3 font-medium">Niveau</th>
                  <th className="w-1/3 px-2 pb-3 font-medium">Fortschritt</th>
                  <th className="px-2 pb-3 font-medium">Letzter Durchgang</th>
                  <th className="px-2 pb-3 text-right font-medium">Genauigkeit</th>
                  <th className="px-2 pb-3 text-right font-medium">Zuletzt</th>
                </tr>
              </thead>
              <tbody>
                {stats.lessons.map((l) => {
                  const done = l.status === 'perfect'
                  return (
                    <tr key={l.id} className="border-t border-de-line">
                      <td className="px-2 py-3.5">
                        <Link to={`/lessons/${l.id}`} className="font-medium underline-offset-2 hover:underline">
                          {l.title}
                        </Link>
                        <p className="text-[13px] text-de-slate">{l.grammar_topic}</p>
                      </td>
                      <td className="px-2 py-3.5">
                        <span className="level-badge">{l.level}</span>
                      </td>
                      <td className="px-2 py-3.5">
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-de-line">
                            {l.exercises_mastered > 0 && (
                              <div
                                className="h-full rounded-full bg-de-gold-deep"
                                style={{ width: `${(l.exercises_mastered / Math.max(1, l.exercise_count)) * 100}%` }}
                              />
                            )}
                          </div>
                          <span className="w-12 text-right tabular-nums">
                            {l.exercises_mastered}/{l.exercise_count}
                          </span>
                          {done && <CheckCircle2 className="h-4 w-4 text-green-600" aria-label="abgeschlossen" />}
                        </div>
                      </td>
                      <td className="px-2 py-3.5">
                        <StatusBadge status={l.status} trial={l.last_trial} />
                        {l.trials > 0 && (
                          <p className="mt-0.5 text-xs text-de-slate">
                            {l.trials} {l.trials === 1 ? 'Durchgang' : 'Durchgänge'}
                          </p>
                        )}
                      </td>
                      <td className="px-2 py-3.5 text-right tabular-nums">{pct(l.accuracy)}</td>
                      <td className="whitespace-nowrap px-2 py-3.5 text-right text-de-slate">{relativeTime(l.last_activity)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Weak spots */}
        <Panel title="Schwierigste Übungen" subtitle="Die meisten Fehler aller Zeiten" icon={<AlertTriangle className="h-5 w-5 text-de-red" />}>
          {stats.weak_exercises.length === 0 ? (
            <p className="text-de-slate">Keine Schwachstellen — bisher alles richtig! 🎉</p>
          ) : (
            <ul className="divide-y divide-de-line">
              {stats.weak_exercises.map((w) => (
                <li key={w.exercise_id} className="flex items-start gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{w.question_text}</p>
                    <p className="text-sm text-de-slate">
                      Lösung: <span className="font-medium text-de-ink">{w.correct_answer}</span> · {w.lesson_title}
                    </p>
                  </div>
                  <div className="shrink-0 text-right text-sm">
                    <p className="tabular-nums">{pct(w.accuracy)}</p>
                    <p className="text-xs text-de-slate">{w.wrong}× falsch</p>
                  </div>
                  <Link to={`/lessons/${w.lesson_id}`} className="btn-secondary shrink-0 px-3 py-1 text-sm">
                    Üben
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {/* Recent attempts */}
        <Panel title="Letzte Antworten" icon={<History className="h-5 w-5 text-de-black" />}>
          {stats.recent_attempts.length === 0 ? (
            <p className="text-de-slate">Noch keine Antworten.</p>
          ) : (
            <ul className="divide-y divide-de-line">
              {stats.recent_attempts.map((a) => (
                <li key={a.id} className="flex items-start gap-3 py-2.5 text-sm">
                  {a.is_correct ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" aria-label="richtig" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-de-red" aria-label="falsch" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate">{a.question_text}</p>
                    <p className="truncate text-de-slate">
                      Deine Antwort: <span className="text-de-ink">{a.user_answer}</span>
                      {!a.is_correct && (
                        <>
                          {' '}· Richtig: <span className="font-medium text-de-ink">{a.correct_answer}</span>
                        </>
                      )}
                    </p>
                  </div>
                  <span className="shrink-0 whitespace-nowrap text-xs text-de-slate">{relativeTime(a.timestamp)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Small building blocks used only on this page
// ---------------------------------------------------------------------------

/** Today's spaced-repetition reviews. Loads on its own, so the rest of the page never waits for it. */
function SrsBanner() {
  const [srs, setSrs] = useState<SrsStats | null>(null)

  useEffect(() => {
    fetchSrsDue()
      .then(({ cards: _cards, ...stats }) => setSrs(stats))
      .catch(() => setSrs(null)) // the deck is optional - the dashboard works without it
  }, [])

  if (!srs) return null
  const due = srs.due_count
  const empty = srs.total_cards === 0

  return (
    <section className={`card overflow-hidden ${due > 0 ? 'border-de-black' : ''}`}>
      <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex items-start gap-4">
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${
              due > 0 ? 'bg-de-gold' : 'bg-green-50'
            }`}
          >
            {due > 0 ? <Layers className="h-5 w-5 text-de-ink" /> : <PartyPopper className="h-5 w-5 text-green-700" />}
          </div>
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Repetição Espaçada</h2>
            <p className="mt-0.5 text-sm text-de-slate">
              {empty
                ? 'Conclua uma lição com 100 % — o vocabulário e a gramática dela entram aqui para revisão diária.'
                : due > 0
                  ? 'Vocabulário e gramática das lições concluídas, no momento certo para não esquecer.'
                  : `Tudo revisado por hoje! 🎉${srs.next_due_at ? ` Próxima revisão ${relativeTime(srs.next_due_at, 'pt')}.` : ''}`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
          <dl className="flex gap-6 sm:gap-8">
            <SrsNumber label="Revisões para Hoje" value={due} highlight={due > 0} />
            <SrsNumber label="Cartões no Baralho" value={srs.total_cards} />
            <SrsNumber label="Consolidados > 21d" value={srs.mastered_count} />
          </dl>
          {due > 0 ? (
            <Link to="/review" className="btn-primary">
              <PlayCircle className="h-4 w-4" /> Iniciar Sessão de Revisão
            </Link>
          ) : (
            <button type="button" className="btn-secondary" disabled>
              <CheckCircle2 className="h-4 w-4 text-green-600" /> {empty ? 'Nenhum cartão ainda' : 'Em dia'}
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

function SrsNumber(props: { label: string; value: number; highlight?: boolean }) {
  return (
    <div>
      <dt className="font-condensed text-[13px] font-medium text-de-slate">{props.label}</dt>
      <dd className={`mt-0.5 text-2xl font-semibold tabular-nums ${props.highlight ? 'text-de-ink' : 'text-de-ink/80'}`}>
        {props.value}
      </dd>
    </div>
  )
}

const STATUS_STYLE: Record<LessonStatus, { label: string; cls: string }> = {
  perfect: { label: 'Perfekt', cls: 'bg-green-50 text-green-800 ring-green-200' },
  'needs-retry': { label: 'Wiederholen', cls: 'bg-de-red-soft text-de-red-dark ring-de-red/30' },
  'in-progress': { label: 'Läuft', cls: 'bg-de-gold-soft text-de-ink ring-de-gold-deep/40' },
  'not-started': { label: 'Neu', cls: 'bg-de-paper text-de-slate ring-de-line' },
}

function StatusBadge({ status, trial }: { status: LessonStatus; trial: TrialSummary | null }) {
  const style = STATUS_STYLE[status]
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${style.cls}`}>
      {style.label}
      {trial && (
        <span className="tabular-nums opacity-80">
          {trial.correct}/{trial.total}
        </span>
      )}
    </span>
  )
}

/** "Das solltest du verbessern": grammar topics with open mistakes, and the lessons to retry. */
function FocusTopics({ topics }: { topics: TopicFocus[] }) {
  return (
    <section className="card">
      <div className="flex items-start justify-between gap-4 p-5 pb-4 sm:p-6 sm:pb-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Das solltest du verbessern</h2>
          <p className="mt-0.5 max-w-2xl text-sm text-de-slate">
            Themen mit offenen Fehlern — sie verschwinden, sobald du die Übung in einem neuen Durchgang richtig löst.
          </p>
        </div>
        <Lightbulb className="h-5 w-5 shrink-0 text-de-red" />
      </div>

      {topics.length === 0 ? (
        <p className="flex items-center gap-2 px-5 pb-5 text-green-700 sm:px-6 sm:pb-6">
          <CheckCircle2 className="h-5 w-5" /> Keine offenen Fehler — alle Lektionen sind zuletzt perfekt gelaufen! 🎉
        </p>
      ) : (
        <div className="grid gap-4 px-5 pb-5 sm:px-6 sm:pb-6 md:grid-cols-2">
          {topics.map((t) => (
            <article key={t.topic} className="rounded-lg border border-de-line p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-semibold">{t.topic}</h3>
                  <p className="text-sm text-de-slate">
                    <span className="font-medium text-de-red-dark">
                      {t.open_mistakes} offene{t.open_mistakes === 1 ? 'r' : ''} Fehler
                    </span>{' '}
                    · {t.exercises} Übungen
                  </p>
                </div>
                <div className="w-24 shrink-0 text-right" title={`${t.correct} von ${t.attempts} Antworten richtig`}>
                  <p className="text-xl font-semibold tabular-nums">{pct(t.accuracy)}</p>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-de-line" aria-hidden>
                    {(t.accuracy ?? 0) > 0 && (
                      <div className="h-full rounded-full bg-de-gold-deep" style={{ width: `${(t.accuracy ?? 0) * 100}%` }} />
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-de-slate">Genauigkeit</p>
                </div>
              </div>

              {t.mistakes.length > 0 && (
                <ul className="mt-3 space-y-1.5 text-sm">
                  {t.mistakes.map((m) => (
                    <li key={m.exercise_id} className="rounded-md bg-de-paper px-3 py-2">
                      <p className="text-de-ink">{m.question_text}</p>
                      <p className="text-de-slate">
                        Du: <del className="text-de-red-dark">{m.user_answer}</del> · Richtig:{' '}
                        <span className="font-medium text-green-800">{m.correct_answer}</span>
                      </p>
                    </li>
                  ))}
                  {t.open_mistakes > t.mistakes.length && (
                    <li className="px-3 text-xs text-de-slate">… und {t.open_mistakes - t.mistakes.length} weitere</li>
                  )}
                </ul>
              )}

              {t.lessons.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {t.lessons.map((l) => (
                    <Link
                      key={l.id}
                      to={`/lessons/${l.id}`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-de-line px-2.5 py-1 text-sm font-medium transition-colors hover:border-de-black"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {l.title}
                      <StatusBadge status={l.status} trial={l.last_trial} />
                    </Link>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

function StatTile(props: { label: string; value: string; sub: string }) {
  return (
    <div className="bg-white p-5 sm:px-6">
      <p className="font-condensed text-[15px] font-medium text-de-slate">{props.label}</p>
      <p className="mt-2 text-[1.75rem] font-semibold leading-none tracking-tight tabular-nums sm:text-[2rem]">{props.value}</p>
      <p className="mt-2.5 text-[13px] leading-snug text-de-slate">{props.sub}</p>
    </div>
  )
}

function Panel(props: { title: string; subtitle?: string; icon?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`card p-5 sm:p-6 ${props.className ?? ''}`}>
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{props.title}</h2>
          {props.subtitle && <p className="mt-0.5 text-sm text-de-slate">{props.subtitle}</p>}
        </div>
        {props.icon}
      </div>
      {props.children}
    </section>
  )
}

function Breakdown({ rows, labelFor }: { rows: Stats['by_level']; labelFor: (key: string) => string }) {
  if (rows.length === 0) return <p className="text-sm text-de-slate">Noch keine Daten.</p>
  return (
    <div className="space-y-2.5">
      {rows.map((r) => (
        <MeterBar
          key={r.key}
          label={labelFor(r.key)}
          value={r.accuracy}
          valueLabel={pct(r.accuracy)}
          detail={`${r.correct} von ${r.attempts} richtig`}
        />
      ))}
    </div>
  )
}
