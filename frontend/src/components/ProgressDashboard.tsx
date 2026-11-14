import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  BookCheck,
  CheckCircle2,
  Flame,
  History,
  Lightbulb,
  Loader2,
  PlayCircle,
  RotateCcw,
  Target,
  Trophy,
  Upload,
  XCircle,
} from 'lucide-react'
import { errorMessage, fetchStats } from '../api'
import { TYPE_LABELS } from '../constants'
import { pct, relativeTime } from '../format'
import type { LessonStatus, Stats, TopicFocus, TrialSummary } from '../types'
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
      <div className="flex items-center gap-2 p-8 text-stone-500">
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
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-8">
      {/* Hero */}
      <section className="card relative overflow-hidden">
        <div className="flag-stripe absolute inset-y-0 left-0 w-2" />
        <div className="flex flex-col gap-4 p-6 pl-8 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold">Dein Lernfortschritt</h1>
            <p className="mt-1 text-stone-600">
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
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile
          accent="border-t-de-black"
          icon={<Target className="h-5 w-5 text-de-black" />}
          label="Genauigkeit"
          value={pct(totals.accuracy)}
          sub={`${totals.correct_attempts} von ${totals.attempts} Antworten richtig`}
        />
        <StatTile
          accent="border-t-de-red"
          icon={<Flame className="h-5 w-5 text-de-red" />}
          label="Lernserie"
          value={`${streak.current_days} ${streak.current_days === 1 ? 'Tag' : 'Tage'}`}
          sub={`Rekord: ${streak.longest_days} · ${streak.active_days} Lerntage insgesamt`}
        />
        <StatTile
          accent="border-t-de-gold"
          icon={<Trophy className="h-5 w-5 text-de-gold-deep" />}
          label="Gemeisterte Übungen"
          value={`${totals.exercises_mastered} / ${totals.exercises}`}
          sub={`${totals.exercises_attempted} schon bearbeitet`}
        />
        <StatTile
          accent="border-t-de-black"
          icon={<BookCheck className="h-5 w-5 text-de-black" />}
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
      {totals.attempts > 0 && <FocusTopics topics={stats.focus_topics} />}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Activity chart */}
        <Panel title="Aktivität" subtitle="Beantwortete Übungen pro Tag · letzte 30 Tage" className="lg:col-span-2">
          <ActivityChart data={stats.activity} />
        </Panel>

        {/* Accuracy breakdowns */}
        <Panel title="Genauigkeit" subtitle="Anteil richtiger Antworten">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone-500">Nach Niveau</h3>
          <Breakdown rows={stats.by_level} labelFor={(k) => k} />
          <h3 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-stone-500">Nach Übungstyp</h3>
          <Breakdown rows={stats.by_type} labelFor={(k) => TYPE_LABELS[k] ?? k} />
        </Panel>
      </div>

      {/* Per-lesson progress */}
      <Panel title="Lektionen" subtitle="Gemeisterte Übungen pro Lektion">
        {stats.lessons.length === 0 ? (
          <p className="text-stone-500">
            Noch keine Lektionen. <Link to="/upload" className="font-medium text-de-red hover:underline">Lade deine erste hoch.</Link>
          </p>
        ) : (
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="text-stone-500">
                <tr>
                  <th className="px-2 py-2 font-medium">Lektion</th>
                  <th className="px-2 py-2 font-medium">Niveau</th>
                  <th className="w-1/3 px-2 py-2 font-medium">Fortschritt</th>
                  <th className="px-2 py-2 font-medium">Letzter Durchgang</th>
                  <th className="px-2 py-2 text-right font-medium">Genauigkeit</th>
                  <th className="px-2 py-2 text-right font-medium">Zuletzt</th>
                </tr>
              </thead>
              <tbody>
                {stats.lessons.map((l) => {
                  const done = l.status === 'perfect'
                  return (
                    <tr key={l.id} className="border-t border-stone-100">
                      <td className="px-2 py-2.5">
                        <Link to={`/lessons/${l.id}`} className="font-medium hover:text-de-red">
                          {l.title}
                        </Link>
                        <p className="text-xs text-stone-500">{l.grammar_topic}</p>
                      </td>
                      <td className="px-2 py-2.5">
                        <span className="level-badge">{l.level}</span>
                      </td>
                      <td className="px-2 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-stone-100">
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
                      <td className="px-2 py-2.5">
                        <StatusBadge status={l.status} trial={l.last_trial} />
                        {l.trials > 0 && (
                          <p className="mt-0.5 text-xs text-stone-500">
                            {l.trials} {l.trials === 1 ? 'Durchgang' : 'Durchgänge'}
                          </p>
                        )}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{pct(l.accuracy)}</td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right text-stone-500">{relativeTime(l.last_activity)}</td>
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
            <p className="text-stone-500">Keine Schwachstellen — bisher alles richtig! 🎉</p>
          ) : (
            <ul className="divide-y divide-stone-100">
              {stats.weak_exercises.map((w) => (
                <li key={w.exercise_id} className="flex items-start gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{w.question_text}</p>
                    <p className="text-sm text-stone-500">
                      Lösung: <span className="font-medium text-de-ink">{w.correct_answer}</span> · {w.lesson_title}
                    </p>
                  </div>
                  <div className="shrink-0 text-right text-sm">
                    <p className="tabular-nums">{pct(w.accuracy)}</p>
                    <p className="text-xs text-stone-500">{w.wrong}× falsch</p>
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
            <p className="text-stone-500">Noch keine Antworten.</p>
          ) : (
            <ul className="divide-y divide-stone-100">
              {stats.recent_attempts.map((a) => (
                <li key={a.id} className="flex items-start gap-3 py-2.5 text-sm">
                  {a.is_correct ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" aria-label="richtig" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-de-red" aria-label="falsch" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate">{a.question_text}</p>
                    <p className="truncate text-stone-500">
                      Deine Antwort: <span className="text-de-ink">{a.user_answer}</span>
                      {!a.is_correct && (
                        <>
                          {' '}· Richtig: <span className="font-medium text-de-ink">{a.correct_answer}</span>
                        </>
                      )}
                    </p>
                  </div>
                  <span className="shrink-0 whitespace-nowrap text-xs text-stone-500">{relativeTime(a.timestamp)}</span>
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

const STATUS_STYLE: Record<LessonStatus, { label: string; cls: string }> = {
  perfect: { label: 'Perfekt', cls: 'bg-green-50 text-green-800 ring-green-200' },
  'needs-retry': { label: 'Wiederholen', cls: 'bg-de-red-soft text-de-red-dark ring-de-red/30' },
  'in-progress': { label: 'Läuft', cls: 'bg-de-gold-soft text-de-ink ring-de-gold' },
  'not-started': { label: 'Neu', cls: 'bg-stone-100 text-stone-600 ring-stone-200' },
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
    <section className="card relative overflow-hidden">
      <div className="absolute inset-x-0 top-0 h-1 bg-de-red" />
      <div className="flex items-start justify-between gap-2 p-5 pb-3">
        <div>
          <h2 className="font-semibold">Das solltest du verbessern</h2>
          <p className="text-sm text-stone-500">
            Themen mit offenen Fehlern — sie verschwinden, sobald du die Übung in einem neuen Durchgang richtig löst.
          </p>
        </div>
        <Lightbulb className="h-5 w-5 shrink-0 text-de-red" />
      </div>

      {topics.length === 0 ? (
        <p className="flex items-center gap-2 px-5 pb-5 text-green-700">
          <CheckCircle2 className="h-5 w-5" /> Keine offenen Fehler — alle Lektionen sind zuletzt perfekt gelaufen! 🎉
        </p>
      ) : (
        <div className="grid gap-4 px-5 pb-5 md:grid-cols-2">
          {topics.map((t) => (
            <article key={t.topic} className="rounded-lg border border-stone-200 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-lg font-semibold">{t.topic}</h3>
                  <p className="text-sm text-stone-500">
                    <span className="font-medium text-de-red-dark">
                      {t.open_mistakes} offene{t.open_mistakes === 1 ? 'r' : ''} Fehler
                    </span>{' '}
                    · {t.exercises} Übungen
                  </p>
                </div>
                <div className="w-24 shrink-0 text-right" title={`${t.correct} von ${t.attempts} Antworten richtig`}>
                  <p className="text-xl font-bold tabular-nums">{pct(t.accuracy)}</p>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-stone-100" aria-hidden>
                    {(t.accuracy ?? 0) > 0 && (
                      <div className="h-full rounded-full bg-de-gold-deep" style={{ width: `${(t.accuracy ?? 0) * 100}%` }} />
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-stone-500">Genauigkeit</p>
                </div>
              </div>

              {t.mistakes.length > 0 && (
                <ul className="mt-3 space-y-1.5 text-sm">
                  {t.mistakes.map((m) => (
                    <li key={m.exercise_id} className="rounded-md bg-stone-50 px-3 py-2">
                      <p className="text-de-ink">{m.question_text}</p>
                      <p className="text-stone-500">
                        Du: <del className="text-de-red-dark">{m.user_answer}</del> · Richtig:{' '}
                        <span className="font-medium text-green-800">{m.correct_answer}</span>
                      </p>
                    </li>
                  ))}
                  {t.open_mistakes > t.mistakes.length && (
                    <li className="px-3 text-xs text-stone-500">… und {t.open_mistakes - t.mistakes.length} weitere</li>
                  )}
                </ul>
              )}

              {t.lessons.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {t.lessons.map((l) => (
                    <Link
                      key={l.id}
                      to={`/lessons/${l.id}`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-de-black px-2.5 py-1 text-sm font-medium hover:bg-de-black hover:text-white"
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

function StatTile(props: { accent: string; icon: ReactNode; label: string; value: string; sub: string }) {
  return (
    <div className={`card border-t-4 p-4 ${props.accent}`}>
      <div className="flex items-center justify-between text-sm text-stone-600">
        {props.label}
        {props.icon}
      </div>
      <p className="mt-2 text-3xl font-bold tabular-nums">{props.value}</p>
      <p className="mt-1 text-xs text-stone-500">{props.sub}</p>
    </div>
  )
}

function Panel(props: { title: string; subtitle?: string; icon?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`card p-5 ${props.className ?? ''}`}>
      <div className="mb-4 flex items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">{props.title}</h2>
          {props.subtitle && <p className="text-sm text-stone-500">{props.subtitle}</p>}
        </div>
        {props.icon}
      </div>
      {props.children}
    </section>
  )
}

function Breakdown({ rows, labelFor }: { rows: Stats['by_level']; labelFor: (key: string) => string }) {
  if (rows.length === 0) return <p className="text-sm text-stone-500">Noch keine Daten.</p>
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
