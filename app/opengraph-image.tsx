import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ImageResponse } from 'next/og'
import { AGENT, INK, INK_2, INK_3, LINE, OG_SIZE, OgDot, OgLogo, OgRing, PANEL, PAPER, ogFonts } from '@/lib/og/card'

export const alt =
  'Nacvik. Learn perps on real money. Train the agent that trades for you. Every trade teaches you. Every lesson trains it. How your agent gets ready: watching (you trade, it watches), shadow mode (it calls, you judge), supervised (it asks, you decide), on its own (it trades, you watch). Your agent on the hourly SOL chart: the rail, the two levels it drew, your stop, and its line: at 3×, a 30.8% fall liquidates you; your stop closes it first, at −$1.55.'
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

/** One mode of the four, with both halves of it (yours in ink, its in magenta), and its marks: an illustration of an agent part of the way there. */
function Mode({ name, halves, kind, n, on, live = false }: { name: string; halves: [string, string]; kind: 'dot' | 'ring' | 'pair'; n: number; on: number; live?: boolean }) {
  const its = (h: string) => h.startsWith('It ')
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: 38, borderTop: `1px solid ${LINE}` }}>
      <div style={{ display: 'flex', width: 22 }}>{live ? <OgRing size={14} /> : on >= n ? <OgDot size={9} /> : <div style={{ display: 'flex', width: 10, height: 10, borderRadius: 10, border: `2px solid ${EMPTY}` }} />}</div>
      <div style={{ display: 'flex', width: 166, fontSize: 21, fontWeight: 800, letterSpacing: -0.3, color: INK }}>{name}</div>
      {halves.map((h, i) => (
        <div key={i} style={{ display: 'flex', fontSize: 18, fontWeight: 700, color: its(h) ? AGENT : INK, marginLeft: i ? 6 : 0 }}>
          {h}
        </div>
      ))}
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

/** Your agent at work on the live SOL chart, cut from a production capture on 8 December 2026: the rail and the machine, the two levels it drew, your stop. */
let machine: string | null = null
const machineSrc = () => (machine ??= `data:image/png;base64,${readFileSync(join(process.cwd(), 'lib/og/machine.png')).toString('base64')}`)

/**
 * The card a nacvik.xyz link shows on X, Telegram and Discord: the first screen's line, how an agent gets
 * ready (the four modes and their marks, drawn part of the way, as an illustration), and your agent on the live
 * chart as the trade screen shows it, with the line it said there (a real capture, not a pick).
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
              <Mode name="Watching" halves={['You trade.', 'It watches.']} kind="dot" n={5} on={5} />
              <Mode name="Shadow mode" halves={['It calls.', 'You judge.']} kind="ring" n={5} on={3} live />
              <Mode name="Supervised" halves={['It asks.', 'You decide.']} kind="pair" n={3} on={0} />
              <Mode name="On its own" halves={['It trades.', 'You watch.']} kind="pair" n={1} on={0} />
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
