'use client'

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useAccount } from '@/components/app/account'
import { toMarket } from '@/components/app/held'
import { Room } from '@/components/app/Room'
import { useHx } from '@/components/app/state'
import { stage, useRing, useStage, type At, type RingIn } from '@/components/stage'
import { dayWords } from '@/components/stage/chart/scale'
import { Btn, cx, Do, Main, Page, Row, Rows, Side, Tip, vars, Who, Whole } from '@/components/ui/kit'
import { useCandles } from '@/lib/client/candles'
import { carry } from '@/lib/client/carry'
import { failed } from '@/lib/client/failed'
import { useMovesOf } from '@/lib/client/moves'
import { movesOf, type Moves as Numbers } from '@/lib/markets/moves'
import type { Candle } from '@/lib/markets/types'
import { UnderRing } from '../agent/UnderRing'
import { count } from '../past/words'
import { Days, daysOf, LEAST, reached, settle, type Day } from './days'
import './learn.css'

const NONE: Candle[] = []
/** Nobody's ring yet: the hoop it starts as. */
const NOBODY: RingIn = { key: 'nobody', loops: [], pot: 1 }
/** Without a stop of its agent's to start from. */
const PLAIN = 0.015
/** How far the box over the picture goes past it, up and down, so the handle at its edge is still inside. */
const PAD = 24

const share = (x: number) => `${(Math.abs(x) * 100).toFixed(1)}%`
/** The same, as short as it goes: a 10% stop. */
const short = (x: number) => `${+(Math.abs(x) * 100).toFixed(1)}%`
const signed = (x: number) => `${x < 0 ? '−' : '+'}${share(x)}`
/** Said aloud, 8, 11 and 18 begin with a vowel: an 11.8% stop. */
const a = (n: string) => (/^(8|1[18](\D|$))/.test(n) ? 'an' : 'a')

/**
 * How a market moves: its last ninety days, each as far as it went up and down from where it opened. The line across them is
 * a stop. Pull it, and the title counts the days that would have reached it; take it along, and it's the stop of a trade.
 */
export function Moves() {
  const h = useHx()
  const { v } = h
  const { marketId, market } = v
  const symbol = market?.symbol ?? marketId.replace(/^pac-/, '')
  const account = useAccount()
  const { ring } = useRing()

  const q = useCandles(marketId, '1d', 300_000, true)
  const candles = q.data ?? NONE
  const days = useMemo(() => daysOf(candles, Date.now()), [candles])
  const enough = days.length >= LEAST

  // Its stop, on the side its trades have it, and then wherever you pull it.
  const s = h.learned?.strategy ?? null
  const its = settle((s?.sides.length === 1 && s.sides[0] === 'short' ? 1 : -1) * (s?.stopPct ?? PLAIN))
  const [moved, setMoved] = useState<number | null>(null)
  const [hand, setHand] = useState<number | null>(null)
  const cut = settle(hand ?? moved ?? its)
  const n = useMemo(() => days.filter(d => reached(d, cut)).length, [days, cut])

  const [thing] = useState(() => new Days())
  // It tells the drawing first; the stage below then draws it.
  useLayoutEffect(() => {
    thing.give({ days: enough ? days : [], cut: hand ?? cut, held: hand != null })
  })
  useStage({ place: 'days', thing, ring: h.example || account ? ring : NOBODY, to: { href: '/agent', words: 'Your agent' } })

  const title = enough ? `${n} of ${days.length} days` : `How ${symbol} moves`
  const lead = enough
    ? `${symbol} went ${share(cut)} or more ${cut < 0 ? 'below' : 'above'} where the day opened.`
    : failed(q) && !candles.length
      ? `${symbol}’s days didn’t load. Trying again.`
      : candles.length
        ? `${symbol} has traded here for ${count(days.length, 'day')}. That’s too few to say.`
        : 'Reading its days'
  const side = cut < 0 ? 'long' : 'short'

  return (
    <Page className="swings" data-is={enough ? 'there' : failed(q) ? 'failed' : 'reading'}>
      <header className="over large" data-over="">
        <h1 className="num" style={vars({ '--n': title.length * 0.92 })}>
          {title}
        </h1>
        <p className="lead num wide">
          <Whole>{lead}</Whole>
        </p>
      </header>
      <UnderRing>{s ? `Its stop is ${share(s.stopPct)} away` : 'It learns your stop from your trades'}</UnderRing>
      {enough && <Line thing={thing} days={days} cut={cut} held={hand != null} onHand={setHand} onCut={setMoved} said={`${share(cut)} ${cut < 0 ? 'under' : 'over'} where the day opened. ${n} of ${days.length} days went that far.`} />}
      <Side>
        <Who>
          <p className="lead num tall">
            <Whole>{lead}</Whole>
          </p>
          <Table symbol={symbol} candles={candles} side={side} />
        </Who>
        <Do>
          {enough ? (
            <>
              <p className="aside left">Drag the line. It’s the stop of a {side}.</p>
              <Main>
                <Btn href={toMarket(marketId)} onPress={() => carry({ market: marketId, side, stopPct: Math.abs(cut), from: 'moves' })} data-go="try">
                  Try {a(short(cut))} {short(cut)} stop
                </Btn>
              </Main>
            </>
          ) : (
            <Main>
              <Btn href={toMarket(marketId)}>Go to its chart</Btn>
            </Main>
          )}
        </Do>
      </Side>
    </Page>
  )
}

/** A normal day, a rough one, and the worst for the side the line is on. From a year of CoinGecko's, or this exchange's own days when it has none. */
function Table({ symbol, candles, side }: { symbol: string; candles: Candle[]; side: 'long' | 'short' }) {
  const { moves, asking } = useMovesOf(symbol)
  const own = useMemo(() => movesOf(candles.slice(0, -1).map(c => c.c)), [candles])
  const m: Numbers | null = moves ?? (asking ? null : own)
  const worst = m && (side === 'long' ? m.worstDown : m.worstUp)
  const year = !m || m.days > 350
  // Listed too lately to count from, and CoinGecko has none: no row stands there without its number.
  if (!m && !asking && candles.length) return null
  return (
    <>
      <Rows className="small table">
        <Row words="A normal day" right={m && <b>±{share(m.normal)}</b>} />
        <Row words="One day in 20 goes past" right={m && <b>±{share(m.rough)}</b>} />
        <Row words={`The worst ${year ? 'this year' : `in ${m.days} days`}`} right={worst != null && <b>{signed(worst)}</b>} />
      </Rows>
      <p className="sub">
        {moves ? (
          <a className="link" href="https://www.coingecko.com/en/api?utm_source=nacvik&utm_medium=referral" target="_blank" rel="noreferrer">
            Data by CoinGecko
          </a>
        ) : own && !asking ? (
          'Counted from its days on Pacifica'
        ) : (
          ' '
        )}
      </p>
    </>
  )
}

/** The line, for a hand: the whole of it can be pulled, up and down, and a keyboard moves the dot at its end. */
function Line({ thing, days, cut, held, onHand, onCut, said }: { thing: Days; days: Day[]; cut: number; held: boolean; onHand: (x: number | null) => void; onCut: (x: number) => void; said: string }) {
  const strip = useRef<HTMLDivElement>(null)
  const pin = useRef<HTMLButtonElement>(null)
  const off = useRef<number | null>(null)
  const [over, setOver] = useState<{ x: number; y: number; words: string } | null>(null)

  const place = useCallback(
    ({ room, phone }: At) => {
      const l = thing.at(phone)
      if (!l || !strip.current || !pin.current) return
      const y = l.y - room.y0 + PAD
      strip.current.style.transform = `translateY(${y}px)`
      pin.current.style.transform = `translate(${l.x1 - room.x}px, ${y}px)`
    },
    [thing],
  )
  /** How high a pointer is, on the page the picture is drawn on. */
  const heightOf = (e: PointerEvent) => e.clientY - strip.current!.parentElement!.getBoundingClientRect().top + stage.at.room.y0 - PAD
  const down = (e: PointerEvent<HTMLElement>) => {
    const l = thing.at(stage.at.phone)
    if (e.button > 0 || !l) return
    e.currentTarget.setPointerCapture(e.pointerId)
    off.current = heightOf(e) - l.y
    thing.pick(null)
    setOver(null)
    onHand(cut)
  }
  const move = (e: PointerEvent) => {
    if (off.current != null) onHand(thing.loose(heightOf(e) - off.current))
  }
  const up = () => {
    if (off.current == null) return
    off.current = null
    onCut(cut)
    onHand(null)
  }
  const drag = { onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: up, onLostPointerCapture: up }
  const key = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const [lo, hi] = thing.ends
    const by = e.shiftKey || e.key.startsWith('Page') ? 0.01 : 0.001
    const d = { ArrowUp: by, ArrowRight: by, PageUp: by, ArrowDown: -by, ArrowLeft: -by, PageDown: -by }[e.key]
    const to = e.key === 'Home' ? lo : e.key === 'End' ? hi : d == null ? null : thing.step(cut, d)
    if (to == null) return
    e.preventDefault()
    onCut(to)
  }

  return (
    <>
      <Room
        className="days"
        pad={PAD}
        every={place}
        // Point at a day, and it says how far it went.
        onPointerMove={e => {
          if (e.pointerType === 'touch' || off.current != null) return
          const hit = thing.pick(e.clientX)
          setOver(was => (!hit ? null : was?.x === hit.x ? was : { x: hit.x, y: hit.y0 - 10, words: `${dayWords(hit.day.ts, () => 0)}: ${signed(hit.day.lo)} to ${signed(hit.day.hi)}` }))
        }}
        onPointerLeave={() => (thing.pick(null), setOver(null))}
      >
        <div ref={strip} className="strip" {...drag} />
        <button ref={pin} type="button" className={cx('pin cut', held && 'held')} role="slider" aria-label="Your stop" aria-orientation="vertical" aria-valuemin={Math.round(thing.ends[0] * 1000) / 10} aria-valuemax={Math.round(thing.ends[1] * 1000) / 10} aria-valuenow={Math.round(cut * 1000) / 10} aria-valuetext={said} onKeyDown={key} {...drag}>
          <i />
          <b className="num" aria-hidden>
            {share(cut)}
          </b>
        </button>
      </Room>
      {over && (
        <Tip x={over.x} y={over.y} w={stage.at.W}>
          {over.words}
        </Tip>
      )}
    </>
  )
}
