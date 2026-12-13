import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ImageResponse } from 'next/og'
import { AGENT, INK, INK_2, INK_3, LINE, OG_SIZE, OgDot, OgLogo, OgRing, PANEL, PAPER, ogFonts } from '@/lib/og/card'

export const alt =
  'Nacvik. Learn perps on real money. Train the agent that trades for you. Every trade teaches you. Every lesson trains it. How your agent gets ready: learning (you trade, it learns; it practises with practice money), ready (it says so, you unlock it), trading (it trades inside your limits, you watch). Your agent on the hourly SOL chart: the rail, the two levels it drew, your stop, and its line: at 3×, a 30.8% fall liquidates you; your stop closes it first, at −$1.55.'
export const size = OG_SIZE
export const contentType = 'image/png'
export const runtime = 'nodejs'

const WIDE = { fontFamily: 'Archivo Wide', fontWeight: 900, letterSpacing: -1.8 } as const

/** One headline line, a word at a time (a space of the wide cut at 44 px is 12 px); a word starting with * is your agent's, in magenta. */
function Line({ words }: { words: string[] }) {
  return (
    <div style={{ display: 'flex' }}>
      {words.map((w, i) => (
        <div key={i} style={{ display: 'flex', flexShrink: 0, marginRight: i < words.length - 1 ? 12 : 0, color: w.startsWith('*') ? AGENT : INK }}>
          {w.replace(/^\*/, '')}
        </div>
      ))}
    </div>
  )
}

const EMPTY = '#A3A39E'

type Kind = 'dot' | 'ring' | 'check'

/** One mark: your trade (a dot), one of its practice trades (a ring), or one of its ready checks (a ring that fills). */
function Mark({ kind, on }: { kind: Kind; on: boolean }) {
  if (kind === 'dot') return <div style={{ display: 'flex', width: 14, height: 14, borderRadius: 14, background: on ? INK : 'transparent', border: on ? 'none' : `2px solid ${EMPTY}` }} />
  if (kind === 'check') return <div style={{ display: 'flex', width: 16, height: 16, borderRadius: 16, border: on ? `4px solid ${AGENT}` : `2px solid ${EMPTY}` }} />
  return <div style={{ display: 'flex', width: 13, height: 13, borderRadius: 13, border: on ? `3.5px solid ${AGENT}` : `2px dashed ${EMPTY}` }} />
}

type Beat = { halves: [string, string]; kind?: Kind; n?: number; on?: number }

/** One of the three states, each beat in it with both halves (yours in ink, its in magenta) and its marks: an illustration of an agent part of the way there. */
function State({ name, beats, at = 'todo' }: { name: string; beats: Beat[]; at?: 'done' | 'now' | 'todo' }) {
  const its = (h: string) => h.startsWith('It ')
  return (
    <div style={{ display: 'flex', borderTop: `1px solid ${LINE}` }}>
      <div style={{ display: 'flex', width: 22, height: 38, alignItems: 'center' }}>
        {at === 'now' ? <OgRing size={14} /> : at === 'done' ? <OgDot size={9} /> : <div style={{ display: 'flex', width: 10, height: 10, borderRadius: 10, border: `2px solid ${EMPTY}` }} />}
      </div>
      <div style={{ display: 'flex', width: 132, height: 38, alignItems: 'center', fontSize: 21, fontWeight: 800, letterSpacing: -0.3, color: INK }}>{name}</div>
      <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
        {beats.map((b, k) => (
          <div key={k} style={{ display: 'flex', alignItems: 'center', height: 38 }}>
            {b.halves.map((h, i) => (
              <div key={i} style={{ display: 'flex', fontSize: 18, fontWeight: 700, color: its(h) ? AGENT : INK, marginLeft: i ? 6 : 0 }}>
                {h}
              </div>
            ))}
            <div style={{ display: 'flex', flex: 1 }} />
            <div style={{ display: 'flex', alignItems: 'center' }}>
              {Array.from({ length: b.n ?? 0 }, (_, i) => (
                <div key={i} style={{ display: 'flex', marginLeft: i ? (b.kind === 'ring' ? 4 : 8) : 0 }}>
                  <Mark kind={b.kind ?? 'dot'} on={i < (b.on ?? 0)} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Your agent at work on the live SOL chart, cut from a production capture on 8 December 2026: the rail and the machine, the two levels it drew, your stop. */
let machine: string | null = null
const machineSrc = () => (machine ??= `data:image/png;base64,${readFileSync(join(process.cwd(), 'lib/og/machine.png')).toString('base64')}`)

/**
 * The card a nacvik.xyz link shows on X, Telegram and Discord: the first screen's line, how an agent gets
 * ready (Learning, Ready, Trading, with their marks drawn part of the way, as an illustration), and your agent on
 * the live chart as the trade screen shows it, with the line it said there (a real capture, not a pick).
 */
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: PAPER, padding: '44px 64px 40px', fontFamily: 'Archivo', color: INK }}>
        <div style={{ display: 'flex', flex: 1 }}>
          <div style={{ display: 'flex', flexDirection: 'column', width: 584 }}>
            <OgLogo size={32} />
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 24, fontSize: 44, lineHeight: 1.04, ...WIDE }}>
              <Line words={['Learn', 'perps']} />
              <Line words={['on', 'real', 'money.']} />
              <Line words={['Train', 'the', '*agent']} />
              <Line words={['that', 'trades', 'for', 'you.']} />
            </div>
            <div style={{ display: 'flex', marginTop: 14, fontSize: 22, fontWeight: 600, lineHeight: 1.3, color: INK_2, width: 560 }}>
              Every trade teaches you. Every lesson trains it.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 18, width: 560 }}>
              <State
                name="Learning"
                at="now"
                beats={[
                  { halves: ['You trade.', 'It learns.'], kind: 'dot', n: 5, on: 5 },
                  { halves: ['It practises.', 'You check.'], kind: 'ring', n: 10, on: 7 },
                ]}
              />
              <State name="Ready" beats={[{ halves: ['It says so.', 'You unlock.'], kind: 'check', n: 4, on: 1 }]} />
              <State name="Trading" beats={[{ halves: ['It trades.', 'You watch.'] }]} />
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, marginLeft: 28, padding: '26px 26px 24px', background: PANEL, borderRadius: 28, border: `1px solid ${LINE}` }}>
            <div style={{ display: 'flex', alignItems: 'center', fontSize: 17, fontWeight: 800, color: INK }}>
              <OgRing size={14} />
              <div style={{ display: 'flex', marginLeft: 10 }}>Your agent, on the chart</div>
              <div style={{ display: 'flex', marginLeft: 8, fontWeight: 500, color: INK_3 }}>· SOL 1h</div>
            </div>
            <div style={{ display: 'flex', marginTop: 14, borderRadius: 16, overflow: 'hidden', border: `1px solid ${LINE}`, background: PAPER }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={machineSrc()} width={408} height={282} style={{ width: 408, height: 282, objectFit: 'cover', objectPosition: 'left top' }} alt="" />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', marginTop: 16, fontSize: 14, fontWeight: 800, letterSpacing: 1.2, color: INK_3 }}>
              <div style={{ display: 'flex', color: AGENT }}>MEASURED</div>
              <div style={{ display: 'flex', marginLeft: 6 }}>· YOUR STOP</div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 6, fontSize: 21, fontWeight: 500, lineHeight: 1.3, color: INK }}>
              <div style={{ display: 'flex' }}>At 3×, a 30.8% fall liquidates you.</div>
              <div style={{ display: 'flex' }}>Your stop closes it first, at −$1.55.</div>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 28, paddingTop: 20, borderTop: `1px solid ${LINE}` }}>
          <div style={{ display: 'flex', fontSize: 22, fontWeight: 800, letterSpacing: -0.4 }}>nacvik.xyz</div>
          <div style={{ display: 'flex', fontSize: 19, fontWeight: 500, color: INK_3 }}>Live on Solana mainnet</div>
        </div>
      </div>
    ),
    { ...size, fonts: ogFonts() },
  )
}
