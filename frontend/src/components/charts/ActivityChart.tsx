import { useState } from 'react'
import type { DayActivity } from '../../types'
import { longDate, pct, shortDate } from '../../format'

/** Round the axis maximum up to a clean value and return the tick values. */
function niceTicks(max: number): number[] {
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]
  const step = steps.find((s) => max / s <= 4) ?? Math.ceil(max / 4)
  const top = Math.max(step, Math.ceil(max / step) * step)
  const ticks = []
  for (let t = 0; t <= top; t += step) ticks.push(t)
  return ticks
}

interface Props {
  data: DayActivity[]
}

/**
 * Column chart: exercises answered per day.
 * Single series → no legend (the card title names it). Hover/focus a day for details;
 * a table view below carries the same numbers for screen readers.
 */
export default function ActivityChart({ data }: Props) {
  const [active, setActive] = useState<number | null>(null)
  const ticks = niceTicks(Math.max(1, ...data.map((d) => d.attempts)))
  const top = ticks[ticks.length - 1]
  const activeDay = active != null ? data[active] : null
  const studiedDays = data.filter((d) => d.attempts > 0)

  return (
    <div>
      <div className="flex gap-2">
        {/* Y axis labels */}
        <div className="relative h-44 w-6 shrink-0 text-right text-xs text-stone-500">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: `${(t / top) * 100}%` }}>
              {t}
            </span>
          ))}
        </div>

        <div className="relative h-44 flex-1" onMouseLeave={() => setActive(null)}>
          {/* Hairline gridlines */}
          {ticks.map((t) => (
            <div
              key={t}
              className={`absolute inset-x-0 h-px ${t === 0 ? 'bg-stone-300' : 'bg-stone-100'}`}
              style={{ bottom: `${(t / top) * 100}%` }}
            />
          ))}

          {/* Columns. Each slot is a full-height hit target; the bar inside is ≤ 24px wide. */}
          <div className="absolute inset-0 flex items-stretch gap-[2px]">
            {data.map((d, i) => (
              <div
                key={d.date}
                tabIndex={0}
                aria-label={`${longDate(d.date)}: ${d.attempts} Antworten, ${d.correct} richtig`}
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                className="flex flex-1 cursor-default items-end justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-de-gold"
              >
                {d.attempts > 0 && (
                  <div
                    className={`w-full max-w-[24px] rounded-t-[4px] transition-opacity ${
                      active != null && active !== i ? 'opacity-40' : ''
                    } bg-de-gold-deep`}
                    style={{ height: `${(d.attempts / top) * 100}%` }}
                  />
                )}
              </div>
            ))}
          </div>

          {/* Tooltip */}
          {activeDay && active != null && (
            <div
              className="pointer-events-none absolute -top-2 z-10 w-44 -translate-x-1/2 -translate-y-full rounded-md bg-de-black px-3 py-2 text-xs text-white shadow-lg"
              style={{ left: `clamp(5.5rem, ${((active + 0.5) / data.length) * 100}%, calc(100% - 5.5rem))` }}
            >
              <p className="font-semibold">{longDate(activeDay.date)}</p>
              <p>
                {activeDay.attempts} Antworten · {activeDay.correct} richtig
              </p>
              {activeDay.attempts > 0 && <p className="text-stone-300">Genauigkeit {pct(activeDay.correct / activeDay.attempts)}</p>}
            </div>
          )}
        </div>
      </div>

      {/* X axis: first day, weekly marks, today */}
      <div className="ml-8 mt-1 flex gap-[2px] text-xs text-stone-500">
        {data.map((d, i) => (
          <span key={d.date} className="flex-1 whitespace-nowrap text-center">
            {i === data.length - 1 ? 'Heute' : (data.length - 1 - i) % 7 === 0 ? shortDate(d.date) : ''}
          </span>
        ))}
      </div>

      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-stone-500 hover:text-de-ink">Als Tabelle anzeigen</summary>
        {studiedDays.length === 0 ? (
          <p className="mt-2 text-stone-500">Keine Aktivität in diesem Zeitraum.</p>
        ) : (
          <table className="mt-2 w-full text-left">
            <thead className="text-stone-500">
              <tr>
                <th className="py-1 font-medium">Tag</th>
                <th className="py-1 text-right font-medium">Antworten</th>
                <th className="py-1 text-right font-medium">Richtig</th>
                <th className="py-1 text-right font-medium">Genauigkeit</th>
              </tr>
            </thead>
            <tbody>
              {studiedDays.map((d) => (
                <tr key={d.date} className="border-t border-stone-100">
                  <td className="py-1">{longDate(d.date)}</td>
                  <td className="py-1 text-right tabular-nums">{d.attempts}</td>
                  <td className="py-1 text-right tabular-nums">{d.correct}</td>
                  <td className="py-1 text-right tabular-nums">{pct(d.correct / d.attempts)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </details>
    </div>
  )
}
