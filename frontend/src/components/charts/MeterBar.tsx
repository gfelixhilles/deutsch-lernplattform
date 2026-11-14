interface Props {
  label: string
  /** 0..1, or null when there is no data yet */
  value: number | null
  /** Text shown at the end of the bar, e.g. "67 %" */
  valueLabel: string
  /** Extra detail shown on hover and to screen readers */
  detail?: string
}

/** A horizontal progress / accuracy bar with the value labelled at its tip. */
export default function MeterBar({ label, value, valueLabel, detail }: Props) {
  const width = value == null ? 0 : Math.max(0, Math.min(1, value)) * 100
  return (
    <div className="flex items-center gap-3 text-sm" title={detail}>
      <span className="w-28 shrink-0 truncate text-stone-600">{label}</span>
      <div
        className="h-2.5 flex-1 overflow-hidden rounded-full bg-stone-100"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value == null ? undefined : Math.round(width)}
        aria-valuetext={detail ?? valueLabel}
      >
        {width > 0 && <div className="h-full rounded-full bg-de-gold-deep" style={{ width: `${width}%` }} />}
      </div>
      <span className="w-12 shrink-0 text-right tabular-nums text-de-ink">{valueLabel}</span>
    </div>
  )
}
