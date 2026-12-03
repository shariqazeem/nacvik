import { ImageResponse } from 'next/og'
import { AGENT, INK, INK_2, INK_3, LINE, LOSS, OG_SIZE, OgDot, OgLogo, OgRing, PANEL, PAPER, ogFonts } from '@/lib/og/card'

export const alt =
  'Nacvik. You trade. Your agent learns how you trade. Then it trades for you. A practice trade on Solana: long SOL with $100 at 5×, stop 2%, which costs $10.40 at its stop, not your $100.'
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

/** The card a parallaxpay.xyz link shows on X, Telegram and Discord: the first screen's line, the wire of eight jobs, and the sentence with its loss in dollars. */
export default function OpenGraphImage() {
  // The wire mid-handover: four jobs still yours (ink), four held by your agent (magenta rings).
  const beads = [0, 1, 2, 3, 4, 5, 6, 7]
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: PAPER, padding: '50px 64px 44px', fontFamily: 'Archivo', color: INK }}>
        <div style={{ display: 'flex', flex: 1 }}>
          <div style={{ display: 'flex', flexDirection: 'column', width: 660 }}>
            <OgLogo size={32} />
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 48, fontSize: 48, lineHeight: 1.1, ...WIDE }}>
              <Line words={['You', 'trade.']} />
              <Line words={['Your', '*agent', 'learns']} />
              <Line words={['how', 'you', 'trade.']} />
              <Line words={['Then', '*it', 'trades', 'for', 'you.']} />
            </div>
            <div style={{ display: 'flex', marginTop: 22, fontSize: 25, fontWeight: 500, lineHeight: 1.3, color: INK_2, width: 560 }}>
              It keeps what works for you and skips the habits that cost you.
            </div>
            <div style={{ display: 'flex', alignItems: 'center', marginTop: 34, width: 560 }}>
              <OgDot size={36} />
              <div style={{ display: 'flex', flex: 1, alignItems: 'center', justifyContent: 'space-between', margin: '0 18px', position: 'relative' }}>
                <div style={{ display: 'flex', position: 'absolute', left: 0, right: 0, top: 9, height: 2, background: LINE }} />
                {beads.map(i => (i < 4 ? <OgDot key={i} size={20} /> : <OgRing key={i} size={20} />))}
              </div>
              <OgRing size={36} />
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, marginLeft: 24, padding: '30px 30px 28px', background: PANEL, borderRadius: 28, border: `1px solid ${LINE}` }}>
            <div style={{ display: 'flex', fontSize: 17, fontWeight: 500, color: INK_3, letterSpacing: 0.4 }}>PRACTICE · LIVE PRICES</div>
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 14, fontSize: 31, fontWeight: 800, lineHeight: 1.22, letterSpacing: -0.8 }}>
              <div style={{ display: 'flex' }}>Long SOL with $100</div>
              <div style={{ display: 'flex' }}>at 5×, stop 2%</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', marginTop: 26 }}>
              <div style={{ display: 'flex', flex: 1, height: 0, borderTop: `3px dashed ${LOSS}` }} />
              <div style={{ display: 'flex', marginLeft: 12, fontSize: 17, fontWeight: 800, color: LOSS }}>STOP</div>
            </div>
            <div style={{ display: 'flex', marginTop: 16, fontSize: 64, lineHeight: 1, color: LOSS, ...WIDE }}>−$10.40</div>
            <div style={{ display: 'flex', marginTop: 8, fontSize: 27, fontWeight: 800, letterSpacing: -0.6 }}>not your $100.</div>
            <div style={{ display: 'flex', marginTop: 'auto', fontSize: 19, fontWeight: 500, lineHeight: 1.3, color: INK_2 }}>
              You see the loss in dollars before you open. Free, no wallet needed.
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 30, paddingTop: 20, borderTop: `1px solid ${LINE}` }}>
          <div style={{ display: 'flex', fontSize: 22, fontWeight: 800, letterSpacing: -0.4 }}>parallaxpay.xyz</div>
          <div style={{ display: 'flex', fontSize: 19, fontWeight: 500, color: INK_3 }}>Live on Solana · Pacifica · Claude · CoinGecko</div>
        </div>
      </div>
    ),
    { ...size, fonts: ogFonts() },
  )
}
