import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Shared pieces for the cards a Nacvik link shows on X, Telegram and Discord (next/og).
 * The site's own tokens and Archivo only. Magenta is the agent's mark and nothing else.
 *
 * The fonts are static instances of Archivo (SIL Open Font License 1.1, The Archivo Project Authors),
 * cut from the variable font with fontTools: 500, 800 and 900 at normal width, and the wide black (900
 * at 122% width) the site uses for headlines and money. Their licence travels in each file's name table.
 */

export const OG_SIZE = { width: 1200, height: 630 }

export const PAPER = '#FFFFFF'
export const PANEL = '#F6F6F4'
export const LINE = '#E6E6E3'
export const INK = '#0B0B0C'
export const INK_2 = '#3F3F46'
export const INK_3 = '#8D8D94'
export const AGENT = '#D21DBE'
export const LOSS = '#C8401C'
export const PROFIT = '#12805A'

type OgFont = { name: string; data: Buffer; weight: 500 | 800 | 900; style: 'normal' }

let cached: OgFont[] | null = null

/** Archivo for the card, read once per process. */
export function ogFonts(): OgFont[] {
  if (cached) return cached
  const dir = join(process.cwd(), 'lib/og/fonts')
  cached = [
    { name: 'Archivo', data: readFileSync(join(dir, 'Archivo-500.ttf')), weight: 500, style: 'normal' },
    { name: 'Archivo', data: readFileSync(join(dir, 'Archivo-800.ttf')), weight: 800, style: 'normal' },
    { name: 'Archivo', data: readFileSync(join(dir, 'Archivo-900.ttf')), weight: 900, style: 'normal' },
    { name: 'Archivo Wide', data: readFileSync(join(dir, 'ArchivoWide-900.ttf')), weight: 900, style: 'normal' },
  ]
  return cached
}

/** You: the ink dot. */
export function OgDot({ size }: { size: number }) {
  return <div style={{ display: 'flex', width: size, height: size, borderRadius: 999, background: INK }} />
}

/** Your agent: the hollow magenta ring, drawn as the app draws it (components/nacvik/bits.tsx). Never filled. */
export function OgRing({ size }: { size: number }) {
  return <div style={{ display: 'flex', width: size, height: size, borderRadius: 999, border: `${Math.max(2, Math.round(size * 0.27))}px solid ${AGENT}` }} />
}

/** The logo, in the app's proportions (Logo in components/nacvik/Shell.tsx): the dot, the ring, the name. */
export function OgLogo({ size = 30 }: { size?: number }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center' }}>
      <OgDot size={size * 0.56} />
      <div style={{ display: 'flex', width: size * 0.2 }} />
      <OgRing size={size * 0.56} />
      <div style={{ display: 'flex', width: size * 0.36 }} />
      <div style={{ display: 'flex', fontFamily: 'Archivo', fontWeight: 900, fontSize: size, color: INK, letterSpacing: -0.035 * size, lineHeight: 1 }}>nacvik</div>
    </div>
  )
}
