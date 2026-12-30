import { PAST_DAYS, pastRun, type PastIn } from './backtest'
import type { Strategy } from './learn'
import { SAYS } from './lines'
import { condWords, itself, SPEC, timeOnly, timeWords, valueWords, type Own, type OwnCond, type OwnSide } from './own'
import { readerOf } from './ownread'

/**
 * A strategy that found no trade in its 30 days, run again without one part of it at a time: which of them held it back,
 * in the words it was given in. It's a count of the past, never a wish that you drop it.
 */

const M15 = 900_000
/** Every run is a tenth of a second's work: this many at most. */
const MOST = 8
const crosses = (c: OwnCond) => c.is === 'crosses-above' || c.is === 'crosses-below'

/** `signal`: what it goes in on. That's looked at only when nothing beside it is to blame. `c`: the one condition it is, when it's one. */
export type Part = { words: string; s: Strategy; signal: boolean; c?: OwnCond; more?: string }

/** The same list with one condition less. A list left empty goes: nothing would be left to go in on, or to hold beside another way in. */
const less = (lists: OwnSide, i: number, j: number): OwnSide | undefined => {
  const out = lists.map((l, a) => (a === i ? l.filter((_, b) => b !== j) : l)).filter(l => l.length)
  return out.length ? out : undefined
}

/** What can be left out of it, one at a time. */
export function partsOf(s: Strategy): Part[] {
  const own = s.own
  const out: Part[] = []
  if (own) {
    const all = [...(own.long ?? []), ...(own.short ?? [])].flat()
    const mirrored = own.long && own.short && own.long.length === own.short.length && own.long.every((l, i) => l.length === own.short![i].length)
    for (const side of ['long', 'short'] as const) {
      if (mirrored && side === 'short') continue
      own[side]?.forEach((list, i) =>
        list.forEach((c, j) => {
          // Alone it is the whole way in.
          if (list.length < 2 && !own.also) return
          const next: Own = { ...own, [side]: less(own[side]!, i, j), ...(mirrored ? { short: less(own.short!, i, j) } : {}) }
          const other = mirrored ? condWords(own.short![i][j], all) : null
          const words = condWords(c, all)
          out.push({ words: other && other !== words ? `“${words}” and “${other}”` : `“${words}”`, s: { ...s, own: next }, signal: crosses(c) && !c.last, ...(other && other !== words ? {} : { c }) })
        }),
      )
    }
    if (!timeOnly(own)) {
      const [hours, days] = [timeWords({ hours: own.hours }), timeWords({ days: own.days })]
      if (hours) out.push({ words: `“only ${hours}”`, s: { ...s, own: { ...own, hours: undefined } }, signal: false })
      if (days) out.push({ words: `“only ${days}”`, s: { ...s, own: { ...own, days: undefined } }, signal: false })
    }
  }
  if (own?.stop) out.push({ words: `“${SAYS.stop(s).replace(/^S/, 's').replace(/[.]$/, '')}”`, s: { ...s, own: { ...own, stop: undefined } }, signal: false, more: 'It was further away each time, or the price had passed it.' })
  if (own?.target) out.push({ words: `“${SAYS.target(s).replace(/^T/, 't').replace(/[.]$/, '')}”`, s: { ...s, own: { ...own, target: undefined } }, signal: false, more: own.target.level ? 'It was too near each time, or there was none.' : 'It was too near each time, or the price had passed it.' })
  if (s.withTrendOnly && s.entry !== 'trend') out.push({ words: `“${SAYS.trend({ withTrendOnly: true }).replace(/^O/, 'o').replace(/[.]$/, '')}”`, s: { ...s, withTrendOnly: false }, signal: false })
  return out
}

/**
 * How near it came: "RSI went no lower than 27.4 there." One that did come true, only never with the rest, says that.
 * Null where neither says anything: a price on several pairs, a value held against another one, or one that has to hold
 * for some candles in a row and got there without staying. `alone`: there's no rest.
 */
export function nearest(c: OwnCond, o: Pick<PastIn, 'markets' | 'to' | 'days'>, alone = false): string | null {
  const unit = SPEC[c.a.of].unit
  if (c.b?.of !== 'number' || c.is === 'near' || (unit === 'price' && o.markets.length > 1) || unit === 'volume' || unit === 'macd') return null
  const up = c.is === 'above' || c.is === 'crosses-above'
  const by = itself(c)
  const to = Math.floor(o.to / M15) * M15
  let most: number | null = null
  for (const m of o.markets) {
    const read = readerOf(m.m15, m.older)
    for (let T = to - (o.days ?? PAST_DAYS) * 86_400_000; T < to; T += M15) {
      const { a } = read.row(by, T)
      if (a != null && (most == null || (up ? a > most : a < most))) most = a
    }
  }
  if (most == null) return null
  const at = (c.b.n ?? 0) * (c.b.times ?? 1)
  if (up ? most > at : most < at) return alone || (c.run ?? 1) > 1 ? null : 'It was true at times, but never together with the rest.'
  const n = Number(most.toFixed(1))
  const said = unit === 'price' ? `$${Number(most.toPrecision(5)).toLocaleString('en-US', { maximumFractionDigits: 10 })}` : unit === 'percent' ? `${n < 0 ? '−' : n > 0 ? '+' : ''}${Math.abs(n)}%` : String(n)
  return `${valueWords(c.a).replace(/^./, x => x.toUpperCase())} went no ${up ? 'higher' : 'lower'} than ${said} there.`
}

/** What held it back, in a sentence or two, or null when no one part of it did. `o`: the test that found nothing. `all`: its parts, where they have names of their own. */
export async function heldBack(o: PastIn, all: Part[] = partsOf(o.s)): Promise<string | null> {
  const parts = all.slice(0, MOST)
  if (!parts.length) {
    // One condition is all there is to it.
    const all = [...(o.s.own?.long ?? []), ...(o.s.own?.short ?? [])].flat()
    return all.length === 1 ? nearest(all[0], o, true) : null
  }
  // What stands beside the signal first: that's what you'd ask about.
  for (const signal of [false, true]) {
    let best: { part: Part; trades: number } | null = null
    for (const part of parts.filter(p => p.signal === signal)) {
      // Whoever else is waiting goes in between.
      await new Promise(r => setImmediate(r))
      const run = pastRun({ ...o, s: part.s })
      const trades = run.trades + run.open
      if (trades && trades > (best?.trades ?? 0)) best = { part, trades }
    }
    if (best) return [`Without ${best.part.words} it would have found ${best.trades === 1 ? 'one' : best.trades}.`, best.part.more ?? (best.part.c && nearest(best.part.c, o))].filter(Boolean).join(' ')
  }
  return null
}
