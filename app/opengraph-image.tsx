import { ImageResponse } from 'next/og'
import { AGENT, INK, INK_2, INK_3, LINE, LOSS, OG_SIZE, OgDot, OgLogo, OgRing, PANEL, PAPER, ogFonts } from '@/lib/og/card'

export const alt =
  'Nacvik. Learn perps by doing. Your agent learns how you trade. Lesson one, on real SOL candles: a long with $20 at 3× and a 2% stop ends at its stop for −$1.25, not your $20.'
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

/** One of the two lessons a replay ends on: yours in ink, your agent's in magenta. */
function Lesson({ agent = false, label, text }: { agent?: boolean; label: string; text: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', marginTop: 14 }}>
      <div style={{ display: 'flex', marginTop: 6 }}>{agent ? <OgRing size={18} /> : <OgDot size={16} />}</div>
      <div style={{ display: 'flex', flexDirection: 'column', marginLeft: 14 }}>
        <div style={{ display: 'flex', fontSize: 17, fontWeight: 800, color: agent ? AGENT : INK }}>{label}</div>
        <div style={{ display: 'flex', fontSize: 22, fontWeight: 800, letterSpacing: -0.4, marginTop: 2, color: INK }}>{text}</div>
      </div>
    </div>
  )
}

/**
 * The card a parallaxpay.xyz link shows on X, Telegram and Discord: the first screen's line, lesson one as the
 * first screen plays it (a long on real SOL candles, its stop, the loss in dollars), and the two lessons a replay
 * ends on. The −$1.25 is the trade's arithmetic, not a pick: $20 at 3× with a 2% stop, plus fees, at its stop.
 */
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: PAPER, padding: '50px 64px 44px', fontFamily: 'Archivo', color: INK }}>
        <div style={{ display: 'flex', flex: 1 }}>
          <div style={{ display: 'flex', flexDirection: 'column', width: 640 }}>
            <OgLogo size={32} />
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 44, fontSize: 50, lineHeight: 1.08, ...WIDE }}>
              <Line words={['Learn', 'perps', 'by', 'doing.']} />
              <Line words={['Your', '*agent', 'learns']} />
              <Line words={['how', 'you', 'trade.']} />
            </div>
            <div style={{ display: 'flex', marginTop: 20, fontSize: 24, fontWeight: 500, lineHeight: 1.3, color: INK_2, width: 580 }}>
              Real trades from $10, with a stop on every order. After each one, you both watch the replay.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 12 }}>
              <Lesson label="You learn" text="A stop ends a losing trade at a loss you chose." />
              <Lesson agent label="Your agent learns" text="Set the stop with the trade, and leave it." />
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
