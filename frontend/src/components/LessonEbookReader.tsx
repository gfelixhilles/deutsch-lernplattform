import { Children, useMemo, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Clock, Printer } from 'lucide-react'
import { GENDER_BADGE } from '../constants'
import type { AIIllustration, Lesson, ReadingSection, VocabularyItem, WikimediaImage } from '../types'
import MermaidDiagram from './MermaidDiagram'
import VisualAssetRenderer, { type VisualAsset } from './VisualAssetRenderer'

// ---------------------------------------------------------------------------
// Reading the lesson's JSON text columns (anything malformed becomes "nothing")
// ---------------------------------------------------------------------------

function parseList(json: string | null | undefined): Record<string, unknown>[] {
  if (!json) return []
  try {
    const data: unknown = JSON.parse(json)
    return Array.isArray(data) ? data.filter((v) => !!v && typeof v === 'object') : []
  } catch {
    return []
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

function parseSections(lesson: Lesson): ReadingSection[] {
  const sections = parseList(lesson.reading_sections_json)
    .map((s) => ({
      subheading: str(s.subheading),
      german_text: str(s.german_text),
      historical_note_pt_br: str(s.historical_note_pt_br),
    }))
    .filter((s) => s.german_text.trim())
  if (sections.length > 0) return sections
  // Lessons generated before the illustrated format: one plain text, no subchapters.
  const text = lesson.reading_text?.trim()
  return text ? [{ subheading: '', german_text: text, historical_note_pt_br: '' }] : []
}

function parseVocabulary(json: string | null | undefined): VocabularyItem[] {
  return parseList(json)
    .map((v): VocabularyItem => {
      const gender = str(v.article_gender)
      return {
        word: str(v.word),
        article_gender: gender === 'der' || gender === 'die' || gender === 'das' ? gender : 'none',
        plural: str(v.plural),
        translation_pt_br: str(v.translation_pt_br) || str(v.translation), // older lessons: translation / example
        example_sentence: str(v.example_sentence) || str(v.example),
      }
    })
    .filter((v) => v.word)
}

/** marker name ("WIKIPEDIA_IMG_1", "AI_ILLUSTRATION_2") -> the picture to draw there */
function collectAssets(lesson: Lesson): Map<string, VisualAsset> {
  const assets = new Map<string, VisualAsset>()
  for (const image of parseList(lesson.wikimedia_images_json) as unknown as WikimediaImage[]) {
    if (typeof image.marker === 'string' && typeof image.image_url === 'string' && /^https:\/\//.test(image.image_url)) {
      assets.set(image.marker, { kind: 'photo', image })
    }
  }
  for (const illustration of parseList(lesson.ai_illustrations_json) as unknown as AIIllustration[]) {
    if (typeof illustration.marker === 'string' && typeof illustration.svg_code === 'string') {
      assets.set(illustration.marker, { kind: 'illustration', illustration })
    }
  }
  return assets
}

const MARKER = /\[((?:WIKIPEDIA_IMG|AI_ILLUSTRATION)_\d+)\]/

type Block = { type: 'text'; text: string } | { type: 'asset'; marker: string }

/** Split a section's text into paragraphs and picture markers, in reading order. */
function splitBlocks(text: string): Block[] {
  return text
    .split(new RegExp(MARKER.source, 'g')) // odd entries are the captured marker names
    .flatMap((part, i): Block[] =>
      i % 2 === 1
        ? [{ type: 'asset', marker: part }]
        : part
            .split(/\n\s*\n/)
            .map((p) => p.trim())
            .filter(Boolean)
            .map((p): Block => ({ type: 'text', text: p })),
    )
}

/** Minutes a learner needs for the German text (slower than a native reader). */
function readingMinutes(sections: ReadingSection[]): number {
  const words = sections
    .map((s) => s.german_text.replace(new RegExp(MARKER.source, 'g'), ' '))
    .join(' ')
    .split(/\s+/)
    .filter(Boolean).length
  return Math.max(1, Math.round(words / 110))
}

function plainText(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => (typeof child === 'string' || typeof child === 'number' ? String(child) : ''))
    .join('')
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

/** How the grammar explanation's Markdown is drawn. */
const MARKDOWN: Components = {
  h1: ({ children }) => <h3 className="mb-2 mt-9 font-serif text-2xl font-semibold first:mt-0">{children}</h3>,
  h2: ({ children }) => <h3 className="mb-2 mt-9 font-serif text-2xl font-semibold first:mt-0">{children}</h3>,
  h3: ({ children }) => <h4 className="mb-1.5 mt-7 font-serif text-xl font-semibold first:mt-0">{children}</h4>,
  h4: ({ children }) => <h5 className="mb-1 mt-5 font-semibold first:mt-0">{children}</h5>,
  p: ({ children }) => <p className="my-3 leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="my-3 list-disc space-y-1.5 pl-5 marker:text-amber-700">{children}</ul>,
  ol: ({ children }) => <ol className="my-3 list-decimal space-y-1.5 pl-5 marker:text-amber-700">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed [&>p]:my-1">{children}</li>,
  // Short bold runs are the German endings / articles the rule is about: mark them like a highlighter.
  strong: ({ children }) =>
    plainText(children).length <= 14 ? (
      <strong className="rounded-sm bg-amber-100 px-1 font-semibold">{children}</strong>
    ) : (
      <strong className="font-semibold">{children}</strong>
    ),
  em: ({ children }) => <em className="italic">{children}</em>,
  blockquote: ({ children }) => (
    <blockquote className="my-4 border-l-2 border-amber-700 bg-white/70 px-4 py-2 font-serif text-[17px] [&>p]:my-1.5">
      {children}
    </blockquote>
  ),
  code: ({ children }) => <code className="rounded bg-stone-100 px-1 py-0.5 text-[0.9em]">{children}</code>,
  hr: () => <hr className="my-7 border-stone-300" />,
  table: ({ children }) => (
    <div className="my-5 overflow-x-auto rounded-md border border-stone-300 bg-white print:overflow-visible">
      <table className="w-full border-collapse text-left text-[15px]">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="border-b border-stone-300 bg-amber-50 font-condensed">{children}</thead>,
  tr: ({ children }) => <tr className="border-b border-stone-200 last:border-0">{children}</tr>,
  th: ({ children }) => <th className="px-3 py-2 font-semibold">{children}</th>,
  td: ({ children }) => <td className="px-3 py-2 align-top">{children}</td>,
}


function SectionHeading({ title, gloss }: { title: string; gloss: string }) {
  return (
    <h2 className="mb-6 flex items-baseline gap-3 border-b-2 border-stone-800 pb-2 font-serif text-[1.75rem] font-semibold leading-tight">
      {title}
      <span className="font-condensed text-base font-normal text-stone-500">{gloss}</span>
    </h2>
  )
}

// ---------------------------------------------------------------------------

interface Props {
  lesson: Lesson
}

/**
 * A generated lesson (no PDF) set like an illustrated textbook chapter: reading sections with
 * photos, illustrations and historical notes in the flow of the text, a gender-coloured vocabulary
 * table, and the grammar diagram + explanation. The content is written (and, for older lessons,
 * upgraded) by the backend automatically - the only tool here is "Salvar / Imprimir PDF", which
 * prints just this page (see the @media print rules in index.css).
 */
export default function LessonEbookReader({ lesson }: Props) {
  const sections = useMemo(() => parseSections(lesson), [lesson])
  const blocks = useMemo(() => sections.map((s) => splitBlocks(s.german_text)), [sections])
  const assets = useMemo(() => collectAssets(lesson), [lesson])
  const vocabulary = useMemo(() => parseVocabulary(lesson.vocabulary_json), [lesson.vocabulary_json])
  const grammar = lesson.grammar_explanation_pt_br?.trim() ?? ''
  const diagram = lesson.grammar_diagram_mermaid?.trim() ?? ''
  const empty = sections.length === 0 && vocabulary.length === 0 && !grammar

  return (
    <div className="flex-1 p-4 sm:p-6 lg:p-8 print:p-0">
      <article className="ebook-page mx-auto max-w-3xl rounded-md border border-amber-900/20 bg-[#FBF7EE] px-6 py-8 text-stone-900 lining-nums sm:px-12 sm:py-12">
        {/* Hero */}
        <header className="mb-12 border-b border-amber-900/20 pb-8">
          <div className="mb-6 flex flex-wrap items-center justify-end gap-2 print:hidden">
            <button type="button" onClick={() => window.print()} className="btn-secondary px-3 py-1.5 text-sm">
              <Printer className="h-4 w-4" /> Salvar / Imprimir PDF
            </button>
          </div>

          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className="level-badge bg-white">{lesson.level}</span>
            <span className="rounded border border-amber-900/20 bg-amber-50 px-2 py-0.5 font-condensed text-sm font-medium text-amber-950">
              {lesson.grammar_topic}
            </span>
          </div>
          <h1 className="font-serif text-4xl font-semibold leading-[1.1] sm:text-5xl" lang="de">
            {lesson.title}
          </h1>
          {sections.length > 0 && (
            <p className="mt-5 flex items-center gap-1.5 font-condensed text-[15px] text-stone-600">
              <Clock className="h-4 w-4" aria-hidden /> ca. {readingMinutes(sections)} Min. Lesezeit
            </p>
          )}
        </header>

        {empty && <p className="text-stone-600">Diese Lektion hat weder ein PDF noch einen Lesetext.</p>}

        {/* Illustrated narrative */}
        {sections.length > 0 && (
          <section className="mb-14">
            <SectionHeading title="Leseverstehen" gloss="Leitura" />
            {sections.map((section, index) => (
              <div key={index} className="mb-10 last:mb-0">
                {section.subheading && (
                  <h3 className="mb-3 flex items-baseline gap-3 font-serif text-2xl font-semibold leading-snug" lang="de">
                    <span className="font-condensed text-base font-semibold text-amber-700">{index + 1}</span>
                    {section.subheading}
                  </h3>
                )}
                <div className="font-serif text-[1.1875rem] leading-[1.7]" lang="de">
                  {blocks[index].map((block, i) => {
                    if (block.type === 'asset') {
                      const asset = assets.get(block.marker)
                      return asset ? <VisualAssetRenderer key={`${block.marker}-${i}`} asset={asset} /> : null
                    }
                    // The chapter opens with a drop cap, like a printed textbook.
                    const dropCap = index === 0 && i === blocks[0].findIndex((b) => b.type === 'text')
                    return (
                      <p
                        key={i}
                        className={`my-4 max-w-[66ch] ${
                          dropCap
                            ? 'first-letter:float-left first-letter:mr-2 first-letter:mt-1 first-letter:font-serif first-letter:text-[3.6rem] first-letter:font-semibold first-letter:leading-[0.8] first-letter:text-amber-800'
                            : ''
                        }`}
                      >
                        {block.text}
                      </p>
                    )
                  })}
                </div>
                {section.historical_note_pt_br && (
                  <aside className="historical-note mt-5 rounded-md border border-amber-900/20 border-l-4 border-l-amber-600 bg-amber-50 px-4 py-3" lang="pt-BR">
                    <p className="font-condensed text-sm font-semibold text-amber-900">Nota histórica</p>
                    <p className="mt-1 text-[15px] leading-relaxed text-stone-800">{section.historical_note_pt_br}</p>
                  </aside>
                )}
              </div>
            ))}
          </section>
        )}

        {/* Colour-coded vocabulary */}
        {vocabulary.length > 0 && (
          <section className="mb-14">
            <SectionHeading title="Wortschatz" gloss="Vocabulário" />
            <div className="overflow-x-auto rounded-md border border-stone-300 bg-white print:overflow-visible">
              <table className="w-full border-collapse text-left text-[15px]">
                <thead className="border-b border-stone-300 bg-amber-50 font-condensed">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Deutsch (Wort)</th>
                    <th className="px-3 py-2 font-semibold">Português (Übersetzung)</th>
                    <th className="px-3 py-2 font-semibold">Beispiel (Exemplo)</th>
                  </tr>
                </thead>
                <tbody>
                  {vocabulary.map((v, i) => (
                    <tr key={`${v.word}-${i}`} className="border-b border-stone-200 last:border-0 even:bg-stone-50">
                      <td className="px-3 py-2.5 align-top" lang="de">
                        <span className="flex items-baseline gap-2">
                          {v.article_gender !== 'none' && (
                            <span
                              className={`shrink-0 rounded px-1.5 font-condensed text-[13px] font-semibold ring-1 ${GENDER_BADGE[v.article_gender]}`}
                            >
                              {v.article_gender}
                            </span>
                          )}
                          <span className="font-serif text-[17px] font-semibold">{v.word}</span>
                        </span>
                        {v.plural && <span className="mt-0.5 block text-[13px] text-stone-500">Pl. {v.plural}</span>}
                      </td>
                      <td className="px-3 py-2.5 align-top" lang="pt-BR">
                        {v.translation_pt_br}
                      </td>
                      <td className="px-3 py-2.5 align-top font-serif text-base text-stone-700" lang="de">
                        {v.example_sentence}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Visual grammar studio */}
        {(grammar || diagram) && (
          <section lang="pt-BR">
            <SectionHeading title="Grammatik" gloss="Gramática" />
            {diagram && <MermaidDiagramCard chart={diagram} />}
            {grammar && (
              <div className="text-base">
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN}>
                  {grammar}
                </ReactMarkdown>
              </div>
            )}
          </section>
        )}
      </article>
    </div>
  )
}

/** The grammar rule as a decision path. Draws nothing at all if Gemini's chart is not valid Mermaid. */
function MermaidDiagramCard({ chart }: { chart: string }) {
  const [hidden, setHidden] = useState(false)
  if (hidden) return null
  return (
    <figure className="grammar-diagram mb-8 rounded-md border border-amber-900/25 bg-white p-4 sm:p-5">
      <figcaption className="mb-3 font-condensed text-[15px] font-semibold text-amber-900">
        A regra passo a passo
      </figcaption>
      <MermaidDiagram chart={chart} onError={() => setHidden(true)} />
    </figure>
  )
}
