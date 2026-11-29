import { useState } from 'react'
import type { AIIllustration, WikimediaImage } from '../types'

export type VisualAsset = { kind: 'photo'; image: WikimediaImage } | { kind: 'illustration'; illustration: AIIllustration }

const FRAME = 'visual-asset my-7 overflow-hidden rounded-md border border-amber-900/25 bg-white p-2 sm:p-3'
const CAPTION = 'border-t border-stone-200 px-1 pt-2.5 text-sm leading-snug text-stone-600 mt-2 sm:mt-3'

/**
 * One picture inside the reading text, in an editorial frame with its caption:
 * a real photo from Wikimedia Commons (with author / licence credit) or one of
 * Gemini's SVG illustrations.
 *
 * The SVG is shown through <img> (as a data URL), never injected into the page:
 * scripts and external requests inside an SVG do not run that way.
 */
export default function VisualAssetRenderer({ asset }: { asset: VisualAsset }) {
  const [broken, setBroken] = useState(false)
  if (broken) return null // the photo was deleted or cannot be loaded: leave no empty frame

  if (asset.kind === 'photo') {
    const { image } = asset
    const credit = [image.artist, image.license].filter(Boolean).join(', ')
    return (
      <figure className={FRAME}>
        <img
          src={image.image_url}
          alt={image.description || image.title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          className="mx-auto max-h-[30rem] w-full rounded-sm object-contain"
        />
        <figcaption className={CAPTION}>
          <span className="text-de-ink">{image.description || image.title}</span>{' '}
          <span className="font-condensed text-[13px]">
            {credit && `${credit}, `}
            {image.page_url ? (
              <a href={image.page_url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                via Wikimedia Commons
              </a>
            ) : (
              'via Wikimedia Commons'
            )}
          </span>
        </figcaption>
      </figure>
    )
  }

  const { illustration } = asset
  return (
    <figure className={FRAME}>
      <img
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(illustration.svg_code)}`}
        alt={illustration.title}
        onError={() => setBroken(true)}
        className="mx-auto w-full"
      />
      <figcaption className={CAPTION}>
        <span className="font-serif font-semibold text-de-ink" lang="de">
          {illustration.title}.
        </span>{' '}
        <span lang="pt-BR">{illustration.caption_pt_br}</span>
      </figcaption>
    </figure>
  )
}
