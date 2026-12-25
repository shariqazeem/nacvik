import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * What every card made on the server is made of (next/og), in the app's own colours and type: Archivo only, and magenta
 * is the agent's mark and nothing else. The site's own card is a picture, app/opengraph-image.png (app/lab/card).
 *
 * The fonts are static instances of Archivo (SIL Open Font License 1.1, The Archivo Project Authors), cut from the
 * variable font: 500 and 600 at normal width, and for the name in the logo 800 at 125% width, those letters only. Their
 * licence travels in each file's name table.
 */

export const OG_SIZE = { width: 1200, height: 630 }

export const PAPER = '#FFFFFF'
export const INK = '#0B0B0C'
export const GREY = '#62626A'
export const AGENT = '#D21DBE'
export const LOSS = '#C8401C'
export const PROFIT = '#12805A'

type OgFont = { name: string; data: Buffer; weight: 500 | 600 | 800; style: 'normal' }

let cached: OgFont[] | null = null

/** Archivo for the card, read once per process. */
export function ogFonts(): OgFont[] {
  if (cached) return cached
  const dir = join(process.cwd(), 'lib/og/fonts')
  cached = [
    { name: 'Archivo', data: readFileSync(join(dir, 'Archivo-500.ttf')), weight: 500, style: 'normal' },
    { name: 'Archivo', data: readFileSync(join(dir, 'Archivo-600.ttf')), weight: 600, style: 'normal' },
    { name: 'Archivo Wide', data: readFileSync(join(dir, 'ArchivoWide-800.ttf')), weight: 800, style: 'normal' },
  ]
  return cached
}

/** The logo, in the app's proportions (Mark in components/ui, `.logo` in app/nacvik.css): the dot, the ring, the name in the wide cut. */
export function OgLogo({ size = 30 }: { size?: number }) {
  const [dot, ring] = [size * 0.84, size * 0.92]
  return (
    <div style={{ display: 'flex', alignItems: 'center' }}>
      <div style={{ display: 'flex', width: dot, height: dot, borderRadius: 999, background: INK }} />
      <div style={{ display: 'flex', width: ring, height: ring, marginLeft: size * 0.33, borderRadius: 999, border: `${Math.max(2, Math.round(ring * 0.27))}px solid ${AGENT}` }} />
      <div style={{ display: 'flex', marginLeft: size * 0.5, fontFamily: 'Archivo Wide', fontWeight: 800, fontSize: size, color: INK, letterSpacing: -0.02 * size, lineHeight: 1 }}>nacvik</div>
    </div>
  )
}
