'use client'

import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { agentRead } from '@/components/venue/lib'
import { useVenue } from '@/components/venue/store'
import { createChart, Handles, listen, useAllCandles, type Band, type Box, type Chart, type ChartIn, type Handle, type How, type Look, type Mark, type OnChart, type Said, type Side } from '@/components/stage/chart'
import { Btn, Do, Main, Page, Side as Column, Who } from '@/components/ui/kit'
import { useCandles } from '@/lib/client/candles'
import { px, usd } from '@/lib/client/format'
import { touchTol } from '@/lib/agent/held'
import { FRAME_MS, type Candle, type Frame, type Tf } from '@/lib/markets/types'
import { handsOf } from './hands'

/**
 * The chart on its own, on live candles, in the places the design gives it. This stands in for the stage: it owns the
 * canvas, says when to paint, and draws the dot where the chart says it belongs.
 *
 * /lab/chart?m=pac-SOL&tf=1h&show=draft|short|open|agent|moving|past|whatif|order|marks|bands|quiet|none&colour=1&levels=0&tool=level
 */

const HOUR = 3_600_000
type Q = Record<string, string | undefined>

/** The places of final/js/layout.js: the chart as the tool, and the chart behind the home. */
function placeOf(W: number, H: number, quiet: boolean, past: boolean, words: number): { box: Box; how: How } {
  const phone = W < 760
  const E = phone ? 20 : 48
  const C = phone ? W - 40 : Math.round(Math.max(320, Math.min(400, W * 0.24)))
  const col = W - E - C
  if (quiet) {
    const full = 1.115
    const R = (phone ? 64 : Math.min(C / 2, H * 0.205)) / full
    const nx = phone ? W - E - 2 * R * full - 32 : col - 84
    const top = phone ? 132 : 164
    return { box: { x: 0, y: top, w: nx, h: (phone ? words - 36 : H * 0.625) - top }, how: { quiet: 1, room: 0, step: phone ? 4.3 : (col - 84) / 101, dot: phone ? 9 : 11, edge: E } }
  }
  const edge = phone ? W - E : col - 40
  const top = phone ? 176 : 164
  return { box: { x: 0, y: top, w: edge, h: (phone ? words - 46 : H - 158) - top }, how: { quiet: 0, room: phone ? 150 : 200, step: null, dot: past ? 0 : phone ? 9 : 10, edge: E } }
}

const lookOf = (el: Element, colour: boolean): Look => {
  const s = getComputedStyle(el)
  const c = (n: string) => s.getPropertyValue(n).trim()
  return { paper: c('--paper'), ink: c('--ink'), grey: c('--grey'), faint: c('--faint'), line: c('--line'), agent: c('--agent'), up: c('--up'), down: c('--down'), colour, font: s.fontFamily }
}

const SIZE = { margin: 25, lev: 3 }
const makes = (t: { side: Side; entry: number }, p: number) => {
  const size = SIZE.margin * SIZE.lev
  const m = ((t.side === 'long' ? 1 : -1) * (p - t.entry)) / t.entry
  return size * m - size * 0.0007 * (2 + m)
}
const liqOf = (side: Side, entry: number) => entry * (1 - (side === 'long' ? 1 : -1) * (1 / SIZE.lev - 0.01))

/** The trades to look at, on whatever the market did in the last days. */
function tradeFor(show: string, cs: Candle[], price: number, ms: number): { trade: OnChart | null; others?: OnChart[]; window?: [number, number] } {
  const n = cs.length
  const near = (hours: number) => cs[Math.max(0, n - 1 - Math.round((hours * HOUR) / ms))]
  if (show === 'draft') return { trade: { kind: 'draft', by: 'you', side: 'long', entry: price, stop: price * 0.978, target: price * 1.043, liq: liqOf('long', price), moves: ['stop', 'target'] } }
  if (show === 'short') return { trade: { kind: 'draft', by: 'you', side: 'short', entry: price, stop: price * 1.021, target: price * 0.96, liq: liqOf('short', price), moves: ['stop', 'target'] } }
  if (show === 'order') return { trade: { kind: 'order', by: 'you', side: 'long', entry: price * 0.988, stop: price * 0.968, target: price * 1.03, moves: ['entry', 'stop', 'target'] } }
  if (show === 'open' || show === 'agent' || show === 'moving' || show === 'both') {
    const c = near(26)
    const side: Side = price >= c.c ? 'long' : 'short'
    const d = side === 'long' ? 1 : -1
    const mine: OnChart = { kind: 'open', by: show === 'agent' ? 'agent' : 'you', real: show === 'agent', side, entry: c.c, stop: Math.min(price, c.c) * (1 - (d > 0 ? 0.017 : -0.03)), target: price * (1 + d * 0.031), liq: liqOf(side, c.c), openedAt: c.ts + ms, moves: show === 'agent' ? [] : ['stop', 'target'], moving: show === 'moving' ? ['stop'] : [] }
    const b = near(11)
    const other: OnChart = { kind: 'open', by: show === 'agent' ? 'you' : 'agent', side: 'long', entry: b.c, stop: null, target: null, openedAt: b.ts + ms }
    return { trade: mine, others: show === 'both' || show === 'agent' ? [other] : [] }
  }
  if (show === 'past' || show === 'whatif') {
    const a = near(74)
    const b = near(41)
    const side: Side = b.c >= a.c ? 'long' : 'short'
    const d = side === 'long' ? 1 : -1
    const entry = a.c
    const exit = b.c
    return {
      trade: {
        ...{ kind: 'past', by: 'you', side, entry, exit, stop: entry * (1 - d * 0.021), target: Math.max(exit * (1 + d * 0.006), 0), openedAt: a.ts + ms, closedAt: b.ts + ms, upto: b.ts + ms },
        ...(show === 'whatif' ? { moves: ['stop', 'target', 'entry'], alt: { entry: near(70).c, openedAt: near(70).ts + ms, exit: near(52).c, closedAt: near(52).ts + ms } } : { moves: ['stop', 'target'] }),
      },
      window: [a.ts, b.ts + ms],
    }
  }
  return { trade: null }
}

function marksFor(cs: Candle[], ms: number): Mark[] {
  const n = cs.length
  const back = (h: number) => Math.max(0, n - 1 - Math.round((h * HOUR) / ms))
  const part = (from: number, to: number) => cs.slice(back(from), back(to))
  const low = part(100, 60).reduce((a, c) => (c.l < a.l ? c : a))
  const low2 = part(50, 14).reduce((a, c) => (c.l < a.l ? c : a))
  const high = part(90, 10).reduce((a, c) => (c.h > a.h ? c : a))
  const mid = part(40, 0).reduce((a, c) => a + c.c, 0) / part(40, 0).length
  return [
    { id: 1, kind: 'level', price: high.h },
    { id: 2, kind: 'zone', price: mid * 0.996, price2: mid * 1.003 },
    { id: 3, kind: 'trend', price: low.l, price2: low2.l, t1: low.ts / 1000, t2: low2.ts / 1000 },
    { id: 4, kind: 'note', price: high.h, t1: high.ts / 1000, text: 'Sold off after the news' },
  ]
}

export function ChartLab({ q }: { q: Q }) {
  const v = useVenue()
  const show = q.show ?? 'none'
  const tf = (q.tf ?? '1h') as Frame
  const quiet = show === 'quiet'
  const past = show === 'past' || show === 'whatif'
  const chart = useMemo(createChart, [])
  const all = useAllCandles(v.marketId, (tf === '1m' ? '5m' : tf) as Tf)
  const minutes = useQuery({
    queryKey: ['lab-minutes', v.marketId],
    queryFn: async () => ((await (await fetch(`/api/candles?id=${v.marketId}&tf=1m&from=${Date.now() - 6 * HOUR}&to=${Date.now()}`)).json()) as { candles: Candle[] }).candles,
    enabled: tf === '1m',
    staleTime: Infinity,
  })
  const candles = tf === '1m' ? (minutes.data ?? null) : all.candles
  const { older, ask } = all
  const h1 = useCandles(v.marketId, '1h', 30_000, true).data
  const ms = FRAME_MS[tf]

  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [here, setHere] = useState(true)
  const [read, setRead] = useState('')
  const [chosen, setChosen] = useState<number | string | null>(q.chosen ? Number(q.chosen) : null)
  const [trade, setTrade] = useState<OnChart | null | undefined>(undefined)
  const [marks, setMarks] = useState<Mark[] | null>(null)
  const stats = useStage(chart, stage, canvas, quiet, past, q)

  const price = v.price ?? candles?.[candles.length - 1]?.c ?? null
  const ready = !!candles?.length && price != null
  // What to look at is set up once, on the candles that are there.
  const first = useMemo(() => (ready ? tradeFor(show, candles, price, ms) : null), [ready, show, ms]) // eslint-disable-line react-hooks/exhaustive-deps
  const own = trade === undefined ? (first?.trade ?? null) : trade
  const shown = own?.kind === 'draft' && price != null ? { ...own, entry: price } : own
  const drawn = marks ?? (show === 'marks' && ready ? marksFor(candles, ms) : [])
  const levels = useMemo(() => {
    const r = agentRead(h1, price)
    return q.levels === '0' || !r ? [] : [r.support, r.resistance].filter(l => l != null).map(l => ({ price: l.price, at: l.at, role: l.role, touches: l.touches }))
  }, [h1, price, q.levels])
  const bands: Band[] = show === 'bands' && price != null ? [{ from: price * 0.972, to: price * 1.028, tone: 'ink', words: 'A normal day for SOL, 2.8% either way' }, { from: price * 1.028, to: price * 1.07, tone: 'up', words: 'A long makes money here' }] : []

  const scene: ChartIn = {
    market: v.marketId,
    tf,
    candles,
    price,
    window: past ? first?.window : null,
    trade: shown,
    others: first?.others,
    levels,
    marks: drawn,
    chosen,
    bands,
    tool: (q.tool as ChartIn['tool']) ?? null,
    tol: h1 ? touchTol(h1) : undefined,
    pull: !quiet && !past && !(shown && shown.kind !== 'draft'),
    aim: (side, stop, p) => {
      const d = side === 'long' ? 1 : -1
      const kept = d > 0 ? Math.max(stop, p * 0.72) : Math.min(stop, p * 1.28)
      const risk = Math.abs(p - kept)
      const ahead = levels.map(l => l.price).find(l => d * (l - p) >= risk * 1.2)
      return { stop: kept, target: ahead ?? p + d * risk * 2 }
    },
    catch: (_, p) => levels.map(l => l.price).find(l => Math.abs(chart.y(l) - chart.y(p)) < 7) ?? p,
    older,
  }
  useLayoutEffect(() => chart.set(scene))

  useEffect(
    () =>
      chart.on(e => {
        if (e.what === 'now') setHere(e.here)
        else if (e.what === 'read') setRead(e.candle ? `${e.candle.c}` : '')
        else if (e.what === 'older') ask(e.from, e.to)
        else if (e.what === 'choose') setChosen(e.id)
        else if (e.what === 'pull' && e.phase === 'end') {
          const p = price ?? 0
          const stop = e.stop ?? p * (e.side === 'long' ? 0.98 : 1.02)
          setTrade(e.side ? { kind: 'draft', by: 'you', side: e.side, entry: p, stop, target: e.target ?? 2 * p - stop, liq: liqOf(e.side, p), moves: ['stop', 'target'] } : null)
        } else if (e.what === 'line' && e.phase === 'end') setTrade({ ...own!, [e.part]: e.price })
        else if (e.what === 'mark' && e.phase === 'end') setMarks(drawn.map(m => (m.id === e.id ? { ...m, ...e.to } : m)))
        else if (e.what === 'draw' && e.phase === 'end') setMarks([...drawn, { ...e.mark, id: Date.now() }])
      }),
    [chart, ask, price, own, drawn],
  )

  const say = useCallback(
    (h: Handle): Said => {
      if (h.key === 'dot') return { name: 'The price. Pull down to go long, up to go short', value: px(h.price) }
      if (h.mark) return { name: `Your ${h.mark.kind}`, value: px(h.price) }
      const m = makes(h.trade!, h.price)
      const words = m >= 0 ? `Make ${usd(m)}` : `Lose ${usd(-m)}`
      if (h.key === 'entry') return { name: 'Your price', value: px(h.price), words: past ? 'In here' : `Buy at ${px(h.price)}` }
      return { name: h.key === 'stop' ? 'Stop' : 'Target', value: `${px(h.price)}, ${m >= 0 ? 'makes' : 'loses'} ${usd(Math.abs(m))}`, words, good: m >= 0 }
    },
    [past],
  )
  return (
    <>
      <div className="stage" ref={stage} style={{ pointerEvents: 'auto' }} tabIndex={0} role="group" aria-label={`${v.market?.symbol ?? ''} chart`}>
        <canvas ref={canvas} />
        <Handles chart={chart} follow={stats.follow} say={say} onRemove={m => setMarks(drawn.filter(q => q.id !== m.id))} />
        {!here && (
          <button className="btn soft short" style={{ position: 'absolute', left: 'auto', right: 'calc(var(--C) + var(--edge) + 40px)', bottom: 40, width: 'auto', pointerEvents: 'auto' }} onClick={() => chart.fit()}>
            Now
          </button>
        )}
      </div>
      <Page>
        <div className="head">
          <b>{v.market?.symbol ?? ' '}</b> <span className="num">{price ? px(price).slice(1) : ''}</span>
        </div>
        <Column>
          <Who>
            <p className="sub num">{read}</p>
          </Who>
          <Do>
            <p className="sub">{show}</p>
            <Main>
              <Btn onPress={() => undefined}>Start</Btn>
            </Main>
          </Do>
        </Column>
      </Page>
    </>
  )
}

/** The canvas, the loop and the dot: what the real stage does. */
function useStage(chart: Chart, stage: React.RefObject<HTMLDivElement | null>, canvas: React.RefObject<HTMLCanvasElement | null>, quiet: boolean, past: boolean, q: Q) {
  const after = useRef(new Set<() => void>())
  const follow = useCallback((fn: () => void) => {
    after.current.add(fn)
    return () => void after.current.delete(fn)
  }, [])
  useLayoutEffect(() => {
    const el = stage.current!
    const c = canvas.current!
    const g = c.getContext('2d')!
    let raf = 0
    let look = lookOf(el, q.colour === '1')
    let how: How = {}
    const times: number[] = []
    const frame = (now: number) => {
      raf = 0
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const W = el.clientWidth
      const H = el.clientHeight
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
        c.width = Math.round(W * dpr)
        c.height = Math.round(H * dpr)
        c.style.width = `${W}px`
        c.style.height = `${H}px`
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, W, H)
      const t0 = performance.now()
      const busy = chart.paint(g, now)
      times.push(performance.now() - t0)
      const d = chart.dot()
      const r = how.dot ?? 10
      const strung = q.show === 'open' || q.show === 'agent' || q.show === 'both' || q.show === 'moving'
      g.globalAlpha = d.a
      // The way of a trade that's open runs into it.
      for (const [size, color] of [[strung ? 0 : r + 4, look.paper], [r, look.ink]] as const) {
        g.fillStyle = color
        g.beginPath()
        g.arc(d.x, d.y, size, 0, Math.PI * 2)
        g.fill()
      }
      g.globalAlpha = 1
      for (const fn of after.current) fn()
      if (busy) wake()
    }
    const wake = () => {
      raf ||= requestAnimationFrame(frame)
    }
    const fit = () => {
      const p = placeOf(el.clientWidth, el.clientHeight, quiet, past, el.clientHeight * 0.645)
      how = p.how
      chart.place(p.box, { ...p.how, instant: true })
      wake()
    }
    const dress = () => {
      look = lookOf(el, q.colour === '1')
      chart.look(look)
    }
    const offs = [chart.on(e => e.what === 'wake' && wake()), listen(el, chart)]
    const size = new ResizeObserver(fit)
    size.observe(el)
    const night = new MutationObserver(dress)
    night.observe(document.documentElement, { attributes: true, attributeFilter: ['data-night'] })
    dress()
    fit()
    void document.fonts.ready.then(dress)

    // For the pictures: hold something without letting go, and count what a frame costs.
    handsOf(chart, times)
    return () => {
      cancelAnimationFrame(raf)
      size.disconnect()
      night.disconnect()
      offs.forEach(off => off())
    }
  }, [chart, stage, canvas, quiet, past, q])
  return { follow }
}
