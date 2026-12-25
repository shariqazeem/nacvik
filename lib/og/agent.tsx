import type { ClimbIn } from '@/components/stage/climb'
import type { RingIn } from '@/components/stage/ring/ring'
import { climbOfStrands, ringOfStrands } from '@/components/stage/strands'
import { onRing } from '@/lib/agent/path'
import type { PublicAgent } from '@/lib/client/agent'
import { TEST_TRADES } from '@/lib/live/livetest'
import { GREY, INK, LOSS, OG_SIZE, OgLogo, PAPER, PROFIT } from './card'
import { pictureOf } from './picture'

/** What stands on the card of one agent. Every number is the server's. */
export type AgentCard = {
  /** The biggest words on it: whose agent it is. */
  title: string
  /** One line beside the logo. */
  line: string
  /** Its state, under its ring. */
  state: string
  /** Its own numbers, at most two: what it is, how many, and what they made. */
  facts: { words: string; pnl: number | null }[]
  ring: RingIn
  climb: ClimbIn
}

type Seen = Pick<PublicAgent, 'name' | 'test' | 'ring' | 'climb' | 'strategy'> & { agent: Pick<PublicAgent['agent'], 'mode' | 'ready'>; real: { agent: { trades: number; pnl: number } } }

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** A public agent's card, from what its page shows: real money first, then the practice that counts. */
export function cardOf(a: Seen): AgentCard {
  const trading = a.agent.mode !== 'off'
  const { real, test, climb } = a
  const practice = onRing(a.ring.agent, climb.steps.length, a.strategy != null)
  const ring = { ...a.ring, agent: practice }
  const made = (l: { pnl: number }[]) => Math.round(l.reduce((s, x) => s + x.pnl * 100, 0)) / 100
  const facts: AgentCard['facts'] = []
  if (!trading && test?.running) facts.push({ words: `Live test with real USDC, ${test.trades} of ${TEST_TRADES} trades${test.closed ? ',' : ''}`, pnl: test.closed ? test.pnl : null })
  else if (real.agent.trades) facts.push({ words: `${count(real.agent.trades, 'trade')} with real USDC,`, pnl: real.agent.pnl })
  if (practice.length) facts.push({ words: `${count(practice.length, 'trade')} in practice,`, pnl: made(practice) })
  else if (ring.you.length) facts.push({ words: `${count(ring.you.length, 'trade')} of its trader’s,`, pnl: made(ring.you) })
  return {
    title: a.name,
    line: 'An AI trading agent',
    state: trading ? 'Trading' : a.agent.ready ? 'Ready' : 'Learning',
    facts,
    ring: ringOfStrands(a.name, ring, climb.pot, trading),
    climb: climbOfStrands(ring, climb.steps),
  }
}

const EDGE = 48
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}$${Math.abs(n).toFixed(2)}`
const tone = (n: number) => (n > 0 ? PROFIT : n < 0 ? LOSS : INK)

/** The app's own picture of an agent: its climb and its ring, wound from its own trades, and its name at the bottom left. */
export function agentCard({ title, line, state, facts, ring, climb }: AgentCard) {
  const { width, height } = OG_SIZE
  const p = pictureOf({ ring, climb }, { w: width, h: height, room: { x: EDGE, w: 716, y0: 152, y1: 322 }, x: 968, reach: 142, top: 56, foot: 476 })
  // It has the width up to the ring's edge.
  const size = Math.min(92, 700 / (title.length * 0.53))
  return (
    <div style={{ width, height, display: 'flex', position: 'relative', background: PAPER, fontFamily: 'Archivo', color: INK }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={'data:image/svg+xml;base64,' + Buffer.from(p.svg).toString('base64')} width={width} height={height} alt="" style={{ position: 'absolute', left: 0, top: 0 }} />
      <div style={{ position: 'absolute', left: EDGE, top: 40, display: 'flex', alignItems: 'center' }}>
        <OgLogo size={28} />
        <div style={{ display: 'flex', marginLeft: 26, fontSize: 25, fontWeight: 500, letterSpacing: -0.3, color: GREY }}>{line}</div>
      </div>
      <div style={{ position: 'absolute', left: EDGE, top: p.ready - 40, display: 'flex', fontSize: 26, fontWeight: 600, letterSpacing: -0.6 }}>Ready</div>
      <div style={{ position: 'absolute', left: EDGE, top: p.luck + 8, display: 'flex', fontSize: 21, fontWeight: 500, letterSpacing: -0.2, color: GREY }}>Luck does just as well</div>
      <div style={{ position: 'absolute', left: EDGE, bottom: 42, display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', fontSize: size, lineHeight: 1, fontWeight: 600, letterSpacing: size * -0.045 }}>{title}</div>
        {facts.map((f, i) => (
          <div key={f.words} style={{ display: 'flex', marginTop: i ? 6 : 24, fontSize: 31, fontWeight: 500, letterSpacing: -0.5 }}>
            <div style={{ display: 'flex' }}>{f.words}</div>
            {f.pnl != null && <div style={{ display: 'flex', marginLeft: 8, color: tone(f.pnl), fontWeight: 600 }}>{signed(f.pnl)}</div>}
          </div>
        ))}
      </div>
      <div style={{ position: 'absolute', left: p.under.x, top: p.under.y + 26, display: 'flex', fontSize: 36, fontWeight: 600, letterSpacing: -1 }}>{state}</div>
    </div>
  )
}
