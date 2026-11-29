// Small formatting helpers (German locale).

/** 0.6667 -> "67 %"; null -> "–" */
export function pct(ratio: number | null | undefined): string {
  if (ratio == null) return '–'
  return `${Math.round(ratio * 100)} %`
}

/** "2026-11-13" -> "13.11." (parsed as a local date, not UTC) */
export function shortDate(isoDay: string): string {
  const [y, m, d] = isoDay.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })
}

/** "2026-11-13" -> "Freitag, 13. November" */
export function longDate(isoDay: string): string {
  const [y, m, d] = isoDay.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('de-DE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
}

const RTF = {
  de: new Intl.RelativeTimeFormat('de', { numeric: 'auto' }),
  pt: new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' }),
}

/** ISO timestamp -> "vor 5 Minuten", "gestern", … (pt: "há 5 minutos", "amanhã", …) */
export function relativeTime(iso: string | null, locale: 'de' | 'pt' = 'de'): string {
  if (!iso) return locale === 'de' ? 'noch nie' : 'nunca'
  const rtf = RTF[locale]
  const seconds = (new Date(iso).getTime() - Date.now()) / 1000
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31536000],
    ['month', 2592000],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ]
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit)
  }
  return locale === 'de' ? 'gerade eben' : 'agora'
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
