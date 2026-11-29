import { useEffect, useId, useRef, useState } from 'react'

/**
 * Renders a Mermaid flowchart (the lesson's grammar diagram).
 *
 * The chart text comes from Gemini, so it may be invalid: it is checked first and,
 * if Mermaid cannot read it, nothing is shown and `onError` is called. Mermaid runs in its
 * "strict" security level (labels are sanitised, no click handlers) and is loaded
 * on demand, so pages without a diagram don't download it.
 */
export default function MermaidDiagram({ chart, onError }: { chart: string; onError?: () => void }) {
  const id = `mermaid-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  // The result belongs to one chart text; for any other chart we are still loading.
  const [result, setResult] = useState<{ chart: string; svg: string | null } | null>(null)
  const onErrorRef = useRef(onError)
  useEffect(() => {
    onErrorRef.current = onError
  })

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const { default: mermaid } = await import('mermaid')
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'base',
          fontFamily: '"Sofia Sans Variable", ui-sans-serif, system-ui, sans-serif',
          themeVariables: {
            primaryColor: '#FEF3C7',
            primaryBorderColor: '#B45309',
            primaryTextColor: '#1C1917',
            lineColor: '#78716C',
            edgeLabelBackground: '#FFFFFF',
            fontSize: '15px',
          },
          flowchart: { curve: 'basis', htmlLabels: false },
        })
        if (!(await mermaid.parse(chart, { suppressErrors: true }))) throw new Error('invalid chart')
        const rendered = await mermaid.render(id, chart)
        if (!cancelled) setResult({ chart, svg: rendered.svg })
      } catch {
        document.getElementById(id)?.remove() // Mermaid can leave a half-drawn node behind
        if (!cancelled) {
          setResult({ chart, svg: null })
          onErrorRef.current?.()
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [chart, id])

  const current = result?.chart === chart ? result : null
  if (current === null) return <div className="h-40 animate-pulse rounded bg-stone-100 print:hidden" aria-hidden />
  if (current.svg === null) return null // invalid chart
  return (
    <div
      role="img"
      aria-label="Diagramm zur Grammatikregel"
      className="mermaid-diagram flex justify-center overflow-x-auto [&>svg]:h-auto [&>svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: current.svg }}
    />
  )
}
