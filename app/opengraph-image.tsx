import { ImageResponse } from 'next/og'
import { AGENT, INK, INK_2, INK_3, LINE, LOSS, OG_SIZE, OgDot, OgLogo, OgRing, PANEL, PAPER, ogFonts } from '@/lib/og/card'

export const alt =
  'Nacvik. Train the agent that trades for you. Perps on Solana, real USDC from $10. How your agent gets ready: watching, shadow mode, supervised, on its own. Lesson one, on real SOL candles: a long with $20 at 3× and a 2% stop ends at its stop for −$1.25, not your $20.'
export const size = OG_SIZE
export const contentType = 'image/png'
export const runtime = 'nodejs'

const WIDE = { fontFamily: 'Archivo Wide', fontWeight: 900, letterSpacing: -1.8 } as const

/** One headline line, a word at a time (a space of the wide cut at 48 px is 13 px); a word starting with * is your agent's, in magenta. */
function Line({ words }: { words: string[] }) {
  return (
    <div style={{ display: 'flex' }}>
      {words.map((w, i) => (
        <div key={i} style={{ display: 'flex', flexShrink: 0, marginRight: i < words.length - 1 ? 13 : 0, color: w.startsWith('*') ? AGENT : INK }}>
          {w.replace(/^\*/, '')}
        </div>
      ))}
    </div>
  )
}

const EMPTY = '#A3A39E'

/** One mark of the ready line: your trade (a dot), its call (a ring), or a real trade you said yes to (both). */
function Mark({ kind, on }: { kind: 'dot' | 'ring' | 'pair'; on: boolean }) {
  const dot = (
    <div style={{ display: 'flex', width: 14, height: 14, borderRadius: 14, background: on ? INK : 'transparent', border: on ? 'none' : `2px solid ${EMPTY}` }} />
  )
  const ring = (
    <div style={{ display: 'flex', width: 17, height: 17, borderRadius: 17, border: on ? `4px solid ${AGENT}` : `2px dashed ${EMPTY}` }} />
  )
  if (kind === 'dot') return dot
  if (kind === 'ring') return ring
  return (
    <div style={{ display: 'flex', alignItems: 'center' }}>
      {dot}
      <div style={{ display: 'flex', width: 3 }} />
      {ring}
    </div>
  )
}

/** One mode of the four, with what it needs, and its marks: an illustration of an agent part of the way there. */
function Mode({ name, need, kind, n, on, live = false }: { name: string; need: string; kind: 'dot' | 'ring' | 'pair'; n: number; on: number; live?: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: 40, borderTop: `1px solid ${LINE}` }}>
      <div style={{ display: 'flex', width: 22 }}>{live ? <OgRing size={14} /> : on >= n ? <OgDot size={9} /> : <div style={{ display: 'flex', width: 10, height: 10, borderRadius: 10, border: `2px solid ${EMPTY}` }} />}</div>
      <div style={{ display: 'flex', fontSize: 21, fontWeight: 800, letterSpacing: -0.3, color: INK }}>{name}</div>
      <div style={{ display: 'flex', fontSize: 17, fontWeight: 500, color: INK_3, marginLeft: 8 }}>· {need}</div>
      <div style={{ display: 'flex', flex: 1 }} />
      <div style={{ display: 'flex', alignItems: 'center' }}>
        {Array.from({ length: n }, (_, i) => (
          <div key={i} style={{ display: 'flex', marginLeft: i ? 8 : 0 }}>
            <Mark kind={kind} on={i < on} />
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * The card a parallaxpay.xyz link shows on X, Telegram and Discord: the first screen's line, how an agent gets
 * ready (the four modes and their marks, drawn part of the way, as an illustration), and lesson one as the first
 * screen plays it (a long on real SOL candles, its stop, the loss in dollars). The −$1.25 is the trade's
 * arithmetic, not a pick: $20 at 3× with a 2% stop, plus fees, at its stop.
 */
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: PAPER, padding: '50px 64px 44px', fontFamily: 'Archivo', color: INK }}>
        <div style={{ display: 'flex', flex: 1 }}>
          <div style={{ display: 'flex', flexDirection: 'column', width: 640 }}>
            <OgLogo size={32} />
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 30, fontSize: 48, lineHeight: 1.04, ...WIDE }}>
              <Line words={['Train', 'the', '*agent']} />
              <Line words={['that', 'trades', 'for', 'you.']} />
            </div>
            <div style={{ display: 'flex', marginTop: 16, fontSize: 22, fontWeight: 500, lineHeight: 1.3, color: INK_2, width: 600 }}>
              Perps on Solana, real USDC from $10. Every trade you close teaches you something and gets your agent closer to ready.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 24, width: 610 }}>
              <div style={{ display: 'flex', fontSize: 17, fontWeight: 800, color: INK, marginBottom: 6 }}>Trained the way robots are</div>
              <Mode name="Watching" need="5 of your trades" kind="dot" n={5} on={5} />
              <Mode name="Shadow mode" need="5 calls, no money" kind="ring" n={5} on={3} live />
              <Mode name="Supervised" need="3 of your yeses" kind="pair" n={3} on={0} />
              <Mode name="On its own" need="off switch: yours" kind="pair" n={1} on={0} />
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, marginLeft: 28, padding: '30px 30px 28px', background: PANEL, borderRadius: 28, border: `1px solid ${LINE}` }}>
            <div style={{ display: 'flex', alignItems: 'center', fontSize: 17, fontWeight: 800, color: INK }}>
              <OgDot size={10} />
              <div style={{ display: 'flex', marginLeft: 10 }}>Lesson one</div>
              <div style={{ display: 'flex', marginLeft: 8, fontWeight: 500, color: INK_3 }}>· real SOL candles</div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 16, fontSize: 30, fontWeight: 800, lineHeight: 1.22, letterSpacing: -0.8 }}>
              <div style={{ display: 'flex' }}>Long SOL with $20</div>
              <div style={{ display: 'flex' }}>at 3×, stop 2%</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', marginTop: 26 }}>
              <div style={{ display: 'flex', flex: 1, height: 0, borderTop: `3px dashed ${LOSS}` }} />
              <div style={{ display: 'flex', marginLeft: 12, fontSize: 17, fontWeight: 800, color: LOSS }}>STOP FILLED</div>
            </div>
            <div style={{ display: 'flex', marginTop: 16, fontSize: 68, lineHeight: 1, color: LOSS, ...WIDE }}>−$1.25</div>
            <div style={{ display: 'flex', marginTop: 8, fontSize: 27, fontWeight: 800, letterSpacing: -0.6 }}>not your $20.</div>
            <div style={{ display: 'flex', marginTop: 'auto', fontSize: 19, fontWeight: 500, lineHeight: 1.3, color: INK_2 }}>
              Then the stop is yours to drag, on the same candles.
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 28, paddingTop: 20, borderTop: `1px solid ${LINE}` }}>
          <div style={{ display: 'flex', fontSize: 22, fontWeight: 800, letterSpacing: -0.4 }}>parallaxpay.xyz</div>
          <div style={{ display: 'flex', fontSize: 19, fontWeight: 500, color: INK_3 }}>Live on Solana · Claude · CoinGecko</div>
        </div>
      </div>
    ),
    { ...size, fonts: ogFonts() },
  )
}
