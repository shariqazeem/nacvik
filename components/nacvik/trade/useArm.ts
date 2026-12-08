'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Machine, type Job, type MLevel } from './machine'
import type { Lead } from './useRemember'

/**
 * The machine's work, from what is true now. A new market or candle size: it reads the chart and draws its
 * levels. Price coming up to one of them: it measures the gap. A trade opens: it checks the price it was
 * placed at and measures your stop in dollars. You let go of a stop you dragged: it measures what that stop
 * costs. A trade closes: it runs it back. Nothing true to do: it retracts to the rail and stays quiet.
 */

const pctText = (f: number) => {
  const x = Math.abs(f) * 100
  return `${x < 0.1 ? x.toFixed(2) : x < 10 ? x.toFixed(1) : x.toFixed(0)}%`.replace(/\.0%$/, '%')
}
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)
const did = (l: MLevel) => (l.was === 'held' ? `held ${times(l.touches)}` : l.was === 'turned down' ? `turned price down ${times(l.touches)}` : `turned price ${times(l.touches)}`)
const money = (n: number) => {
  const a = Math.abs(n)
  return `$${a < 0.1 && a > 0 ? a.toFixed(3) : a.toFixed(2)}`
}

export type ArmTrade = {
  key: string
  side: 'long' | 'short'
  entry: number
  stop: number | null
  target: number | null
  /** What the trade loses at the stop, fees in (positive dollars). */
  stopUsd: number | null
  targetUsd: number | null
  /** Its size in dollars, for funding. */
  size: number
  check: { pacifica: number; coingecko: number | null } | null
  /** Your agent placed it: it speaks of its own stop. */
  agents?: boolean
}
export type ArmDraft = {
  side: 'long' | 'short'
  stop: number
  stopUsd: number
  target: number | null
  targetUsd: number | null
  seq: number
  /** The leverage you picked, and where it closes you out at today's price. */
  lev: number
  liq: number
} | null
/** A trade your agent is asking you to take: it draws its own stop and target before you answer. */
export type ArmAsk = { key: string; stop: number; target: number | null; worstUsd: number; bestUsd: number | null; why: string } | null

export function useMachineRef(): Machine {
  const ref = useRef<Machine | null>(null)
  if (!ref.current) ref.current = new Machine()
  const m = ref.current
  // Reduced motion: every move lands at once. What it draws and says stays the same.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const q = window.matchMedia('(prefers-reduced-motion: reduce)')
    const set = () => void (m.still = q.matches)
    set()
    q.addEventListener?.('change', set)
    return () => q.removeEventListener?.('change', set)
  }, [m])
  return m
}

export function useArm({
  machine,
  marketId,
  symbol,
  tf,
  levels,
  days,
  price,
  funding,
  fmt,
  trade,
  draft,
  trace,
  ask = null,
  quiet = false,
  marks = null,
  lead = null,
}: {
  machine: Machine
  marketId: string
  symbol: string
  tf: string
  levels: MLevel[]
  /** How many days of hourly candles the levels come from. */
  days: number | null
  price: number | null
  /** The market's hourly funding rate (a fraction; positive: longs pay). */
  funding: number | null
  fmt: (p: number) => string
  trade: ArmTrade | null
  draft: ArmDraft
  /** A closed trade to run back: its key and the line it ends on. */
  trace: { key: string; line: string } | null
  /** What your agent is asking you to take, if anything. */
  ask?: ArmAsk
  /** Held still: no moves (a sheet covers the chart). */
  quiet?: boolean
  /** Your agent's thirteen marks so far; when one is earned, it inks it on the rail. */
  marks?: { you: number; calls: number; yes: number } | null
  /** What the ticket measures first: a pattern your draft repeats, or the course's lesson for this trade. */
  lead?: Lead | null
}) {
  const levelKey = levels.map(l => l.key).join('|')
  const ready = price != null
  // A closed trade is being run back: the chart shows its path, so the routine reads wait until it's put away.
  const tracing = trace != null
  const priceRef = useRef(price)
  priceRef.current = price
  const near = useRef<{ key: string; at: number } | null>(null)
  // When it last finished a measure of yours (your stop, your leverage): its own routine waits, so your line stays read.
  const mine = useRef(0)
  const tradeSaid = useRef<Record<string, number>>({})
  const levelsRef = useRef(levels)
  levelsRef.current = levels
  // The reading in progress, if any: a trade that was already open waits for it instead of cutting it short.
  const reading = useRef<Promise<boolean> | null>(null)
  // After a job that cut in (your drag, a fresh order), any level left half drawn is drawn again.
  const resume = (ok: boolean) => {
    if (!ok) return
    const miss = levelsRef.current.filter(l => (machine.s.drawn[l.key] ?? 0) < 1)
    if (!miss.length) return
    void machine.run([...miss.map(l => ({ kind: 'draw' as const, key: `draw:${l.key}`, level: l, line: `${fmt(l.price)} ${did(l)}. I marked it.` })), { kind: 'park', key: 'park' }])
  }

  // 1. Read the chart and draw the levels, whenever the market, the candle size or the levels change.
  useEffect(() => {
    if (!ready || quiet || tracing) return
    const p = priceRef.current!
    machine.reset()
    const jobs: Job[] = [
      {
        kind: 'read',
        key: `read:${marketId}:${tf}`,
        doing: `Reading ${symbol} · ${tf === '1h' ? 'hourly' : tf} candles`,
        line: levels.length ? `Read ${days && days > 1 ? `${days} days of ` : ''}${symbol} on the hour. ${levels.length === 1 ? 'One level' : 'Two levels'} it respected.` : `Read ${symbol} on the hour. No level it respected twice yet. I keep reading.`,
      },
    ]
    for (const l of levels) jobs.push({ kind: 'draw', key: `draw:${l.key}`, level: l, line: `${fmt(l.price)} ${did(l)}. I marked it.` })
    const r = levels.find(l => l.role === 'resistance')
    const s = levels.find(l => l.role === 'support')
    if (r && s) jobs.push({ kind: 'measure', key: `gap:${levelKey}`, a: r.price, b: s.price, fx: 0.86, label: `${pctText((r.price - s.price) / s.price)} apart`, tone: 'agent', line: `${symbol} is between ${fmt(s.price)} and ${fmt(r.price)}, ${pctText((r.price - s.price) / s.price)} apart. Between them is where I’d trade it.` })
    else if (r || s) {
      const l = (r ?? s)!
      jobs.push({ kind: 'measure', key: `to:${l.key}`, a: p, b: l.price, fx: 0.94, label: `${pctText((l.price - p) / p)} away`, tone: 'agent', line: `${symbol} is ${pctText((l.price - p) / p)} ${l.price > p ? 'under' : 'over'} ${fmt(l.price)}, where it ${did(l).replace(' price', '')}.` })
    }
    jobs.push({ kind: 'park', key: 'park' })
    const run = machine.run(jobs)
    reading.current = run
    void run.then(() => {
      if (reading.current === run) reading.current = null
    })
  }, [marketId, tf, levelKey, ready, quiet, tracing]) // eslint-disable-line react-hooks/exhaustive-deps

  // 2. Price comes up to a level: measure the gap, at most once every half minute per level.
  useEffect(() => {
    if (price == null || quiet || tracing || machine.s.busy || trade || Date.now() - mine.current < 8000) return
    for (const l of levels) {
      if ((machine.s.drawn[l.key] ?? 0) < 1) continue
      const gap = Math.abs(l.price - price) / price
      if (gap > 0.004) continue
      const t = Date.now()
      if (near.current && near.current.key === l.key && t - near.current.at < 30_000) return
      near.current = { key: l.key, at: t }
      void machine.run([
        { kind: 'measure', key: `near:${l.key}:${Math.round(t / 30_000)}`, a: price, b: l.price, fx: 0.97, label: `${pctText(gap)}`, tone: 'agent', line: `${symbol} is ${pctText(gap)} ${l.price > price ? 'under' : 'over'} ${fmt(l.price)}, where it ${did(l).replace(' price', '')}.` },
        { kind: 'park', key: 'park' },
      ])
      return
    }
  }, [price, levelKey, quiet, trade, tracing]) // eslint-disable-line react-hooks/exhaustive-deps

  // 3. A trade opens: the price check, then the stop measured in dollars.
  const tradeKey = trade?.key ?? null
  useEffect(() => {
    if (!trade || price == null || quiet) return
    if (tradeSaid.current[trade.key]) return
    tradeSaid.current[trade.key] = Date.now()
    const jobs: Job[] = []
    if (trade.check?.coingecko != null) {
      const off = Math.abs(trade.check.pacifica - trade.check.coingecko) / trade.check.coingecko
      jobs.push({ kind: 'check', key: `check:${trade.key}`, p: trade.check.pacifica, label: `${fmt(trade.check.coingecko)} on CoinGecko`, line: `Checked before ${trade.agents ? 'my' : 'your'} order: ${fmt(trade.check.pacifica)} here, ${fmt(trade.check.coingecko)} on CoinGecko, ${pctText(off)} apart.` })
    }
    if (trade.stop != null) {
      const away = Math.abs(price - trade.stop) / price
      jobs.push({ kind: 'measure', key: `stop:${trade.key}`, a: price, b: trade.stop, fx: 1, label: `${pctText(away)} to ${trade.agents ? 'its' : 'your'} stop`, tone: 'down', line: `${trade.agents ? 'My' : 'Your'} stop is ${pctText(away)} away. If price gets there, the trade closes at −${money(trade.stopUsd ?? 0)}, fees in.` })
    } else jobs.push({ kind: 'say', key: `nostop:${trade.key}`, line: 'No stop on this one. Only liquidation would close it.' })
    jobs.push({ kind: 'park', key: 'park' })
    const wait = reading.current
    if (wait) void wait.then(() => machine.run(jobs)).then(resume)
    else void machine.run(jobs).then(resume)
  }, [tradeKey, price != null, quiet]) // eslint-disable-line react-hooks/exhaustive-deps

  // 4. While a trade is open: one true measurement every 20 seconds, only when the number changed.
  const lastMeasure = useRef<{ key: string; v: string } | null>(null)
  useEffect(() => {
    if (!trade || quiet) return
    const id = setInterval(() => {
      const p = priceRef.current
      if (p == null || machine.s.busy) return
      const options: Job[] = []
      if (trade.stop != null) {
        const away = Math.abs(p - trade.stop) / p
        options.push({ kind: 'measure', key: `stop:${trade.key}:${pctText(away)}`, a: p, b: trade.stop, fx: 1, label: `${pctText(away)} to ${trade.agents ? 'its' : 'your'} stop`, tone: 'down', line: `${trade.agents ? 'My' : 'Your'} stop is ${pctText(away)} away now. Hit there, the trade closes at −${money(trade.stopUsd ?? 0)}, fees in.` })
      }
      if (trade.target != null) {
        const away = Math.abs(trade.target - p) / p
        options.push({ kind: 'measure', key: `tp:${trade.key}:${pctText(away)}`, a: p, b: trade.target, fx: 1, label: `${pctText(away)} to take profit`, tone: 'up', line: `Take profit is ${pctText(away)} away: +${money(trade.targetUsd ?? 0)} if it fills, fees in.` })
      }
      if (funding != null && Math.abs(funding) > 0) {
        const perHour = trade.size * funding * (trade.side === 'long' ? 1 : -1)
        options.push({ kind: 'say', key: `funding:${trade.key}`, line: perHour >= 0 ? `Funding costs this trade ${money(perHour)} an hour at today’s rate.` : `Funding pays this trade ${money(-perHour)} an hour at today’s rate.` })
      }
      const pick = options.find(o => o.key !== lastMeasure.current?.key && !(o.kind === 'say' && machine.s.last === o.key))
      if (!pick) return
      lastMeasure.current = { key: pick.key, v: pick.key }
      void machine.run(pick.kind === 'say' ? [pick] : [pick, { kind: 'park', key: 'park' }])
    }, 20_000)
    return () => clearInterval(id)
  }, [tradeKey, quiet, funding]) // eslint-disable-line react-hooks/exhaustive-deps

  // 5. You let go of a stop or take profit you dragged: it measures what it costs, on your numbers.
  const draftSeq = draft?.seq ?? 0
  useEffect(() => {
    if (!draft || !draftSeq || price == null) return
    const away = Math.abs(price - draft.stop) / price
    // A stop just inside one of its levels gets hit by a plain test of that level; past it, the level has room.
    const long = draft.side === 'long'
    const guard = levelsRef.current.find(l => (long ? l.price < price && draft.stop > l.price : l.price > price && draft.stop < l.price) && Math.abs(draft.stop - l.price) / l.price < 0.006)
    const line = guard
      ? `Your stop is ${pctText(Math.abs(draft.stop - guard.price) / guard.price)} ${long ? 'above' : 'under'} ${fmt(guard.price)}, where price ${did(guard).replace(' price', '')}. A test of that level would hit it first.`
      : `A ${pctText(away)} stop costs you ${money(draft.stopUsd)} if it’s hit. Closer costs less, and gets hit more often.`
    void machine
      .run([
        { kind: 'measure', key: `draft:${draftSeq}`, a: price, b: draft.stop, fx: 1, label: `${pctText(away)} · −${money(draft.stopUsd)}`, tone: 'down', line },
        { kind: 'park', key: 'park' },
      ])
      .then(ok => {
        mine.current = Date.now()
        resume(ok)
      })
  }, [draftSeq]) // eslint-disable-line react-hooks/exhaustive-deps

  // 9. You open the ticket or change the leverage. The first measure is what your draft repeats (the ticket
  //    remembers), else the course's lesson for this trade (named first in the strip), else where that leverage
  //    closes you out, so 3× means something before the first trade. Once for each market, side and leverage,
  //    and once for each lesson or pattern, on this page; never over a read.
  const liqKey = draft && price != null ? `${marketId}:${draft.side}:${draft.lev}` : ''
  const liqSaid = useRef<Set<string>>(new Set())
  const leadSaid = useRef<Set<string>>(new Set())
  const leadRef = useRef(lead)
  leadRef.current = lead
  // The chart shows the liquidation mark once it has measured it (or when it already did, earlier on this page).
  const [liqShown, setLiqShown] = useState('')
  const draftRef = useRef(draft)
  draftRef.current = draft

  // Where the ruler ends: at the price, or, past the edge of the scale, at the edge with an arrow.
  const toEdge = (p: number, b: number) => {
    const geo = machine.geo
    if (geo.bot == null || geo.top == null) return { b, open: false }
    const lo = geo.inv(geo.bot - 6)
    const hi = geo.inv(geo.top + 6)
    if (b < Math.min(lo, hi)) return { b: Math.min(lo, hi), open: true }
    if (b > Math.max(lo, hi)) return { b: Math.max(lo, hi), open: true }
    void p
    return { b, open: false }
  }
  const liqJob = (p: number, d: NonNullable<ArmDraft>, key: string): Job => {
    const long = d.side === 'long'
    const dist = Math.abs(p - d.liq) / p
    const e = toEdge(p, d.liq)
    // One decimal, as the ticket says it, so the two never disagree. The line keeps to what holds while you
    // decide: the distance is the leverage's own, and the stop's cost stays put. The prices move with the market,
    // so the chart says them, live (the liquidation mark and the stop's pill), never a line that is seconds old.
    const far = `${(dist * 100).toFixed(1)}%`
    const an = /^(8|1[18](\.|%))/.test(far) ? 'an' : 'a'
    const line = `At ${d.lev}×, ${an} ${far} ${long ? 'fall' : 'rise'} liquidates you. Your stop closes it first, at −${money(d.stopUsd)}.`
    return { kind: 'measure', key: `liq:${key}`, a: p, b: e.b, fx: 0.9, label: `${far} to liquidation`, tone: 'down', line, hold: 1400, open: e.open }
  }
  /** The lead's parts not yet played on this page, as jobs; each is marked played. */
  const leadJobs = (L: Lead, p: number, d: NonNullable<ArmDraft>): Job[] => {
    const jobs: Job[] = []
    for (const part of L.parts) {
      if (leadSaid.current.has(part.id)) continue
      leadSaid.current.add(part.id)
      if (part.liq) {
        jobs.push(liqJob(p, d, `${marketId}:${d.side}:${d.lev}`))
        liqSaid.current.add(`${marketId}:${d.side}:${d.lev}`)
      } else if (part.ruler) {
        const e = toEdge(p, part.ruler.b)
        jobs.push({ kind: 'measure', key: `lead:${part.id}`, a: part.ruler.a, b: e.b, fx: 0.9, label: part.ruler.label, tone: part.ruler.tone, line: part.line, hold: 1600, open: e.open })
      } else if (part.line) jobs.push({ kind: 'say', key: `say:${part.id}`, line: part.line })
    }
    if (jobs.length) jobs.push({ kind: 'park', key: 'park' })
    return jobs
  }
  const unsaid = (L: Lead | null | undefined) => Boolean(L && L.parts.some(x => !leadSaid.current.has(x.id)))
  const playLead = async (jobs: Job[]) => {
    const ok = await machine.run(jobs)
    setLiqShown(`${marketId}:${draftRef.current?.side}:${draftRef.current?.lev}`)
    mine.current = Date.now()
    resume(ok)
  }

  useEffect(() => {
    if (!liqKey) return
    if (quiet || (liqSaid.current.has(liqKey) && !unsaid(leadRef.current))) return void setLiqShown(liqKey)
    let gone = false
    const id = setTimeout(async () => {
      while (reading.current) await reading.current
      const d = draftRef.current
      const p = priceRef.current
      if (gone || !d || p == null || `${marketId}:${d.side}:${d.lev}` !== liqKey) return
      const L = leadRef.current
      const jobs = L && unsaid(L) ? leadJobs(L, p, d) : liqSaid.current.has(liqKey) ? [] : [liqJob(p, d, liqKey), { kind: 'park', key: 'park' } as Job]
      liqSaid.current.add(liqKey)
      if (!jobs.length) return void setLiqShown(liqKey)
      await playLead(jobs)
    }, 650)
    return () => {
      gone = true
      clearTimeout(id)
    }
  }, [liqKey, quiet]) // eslint-disable-line react-hooks/exhaustive-deps

  // 10. While you write: a new pattern your draft repeats gets its ruler and its line, once each on this page.
  const leadId = lead?.id ?? ''
  useEffect(() => {
    if (!leadId || quiet || !liqKey) return
    let gone = false
    const id = setTimeout(async () => {
      // The ticket's first measure (9) plays the lead when it opens; this only takes what shows up after it.
      if (gone || !liqSaid.current.has(liqKey) || !unsaid(leadRef.current)) return
      while (reading.current) await reading.current
      await machine.idle(8000)
      const L = leadRef.current
      const d = draftRef.current
      const p = priceRef.current
      if (gone || !L || L.id !== leadId || !d || p == null || !unsaid(L)) return
      const jobs = leadJobs(L, p, d)
      if (jobs.length) await playLead(jobs)
    }, 900)
    return () => {
      gone = true
      clearTimeout(id)
    }
  }, [leadId, quiet, liqKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // 6. A trade closed: run it back.
  const traceKey = trace?.key ?? null
  useEffect(() => {
    if (!trace) return
    void machine.run([{ kind: 'trace', key: `trace:${trace.key}`, line: trace.line, ms: 1600 }])
  }, [traceKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // 8. It asks first: before you answer, it measures its own stop and target on the chart, in dollars, with its reason.
  //    Never over the read: it waits until the chart is read (again, when the levels arrive late) and its hands are
  //    free, then measures with the newest numbers and reason.
  const askKey = ask?.key ?? null
  const askRef = useRef(ask)
  askRef.current = ask
  useEffect(() => {
    if (!askKey || price == null || quiet) return
    let gone = false
    void (async () => {
      // A read can begin while the last one is waited out (the levels came in): that one goes first as well.
      for (let i = 0; i < 4 && !gone; i++) {
        while (reading.current) await reading.current
        await machine.idle()
        if (!reading.current && !machine.s.busy) break
      }
      const a = askRef.current
      const p = priceRef.current
      if (gone || !a || a.key !== askKey || p == null) return
      const jobs: Job[] = [{ kind: 'measure', key: `ask-stop:${a.key}`, a: p, b: a.stop, fx: 1, label: `−${money(a.worstUsd)} at its stop`, tone: 'down', line: a.why, hold: 1600 }]
      if (a.target != null && a.bestUsd != null)
        jobs.push({ kind: 'measure', key: `ask-target:${a.key}`, a: p, b: a.target, fx: 0.94, label: `+${money(a.bestUsd)} at the target`, tone: 'up', hold: 1600, line: `I’m asking first: −${money(a.worstUsd)} at my stop, +${money(a.bestUsd)} at the target, fees in. Nothing is placed until you say yes.` })
      else jobs.push({ kind: 'say', key: `ask-say:${a.key}`, line: `I’m asking first: −${money(a.worstUsd)} at my stop, fees in. Nothing is placed until you say yes.` })
      jobs.push({ kind: 'park', key: 'park' })
      resume(await machine.run(jobs))
    })()
    return () => {
      gone = true
    }
  }, [askKey, price != null, quiet, levelKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // 7. A trade, a call or a yes counted: it slides to that graduation on its rail and inks it.
  const seenMarks = useRef<{ you: number; calls: number; yes: number } | null>(null)
  const marksKey = marks ? `${marks.you}:${marks.calls}:${marks.yes}` : ''
  useEffect(() => {
    if (!marks) return
    const was = seenMarks.current
    seenMarks.current = marks
    if (!was) return
    let job: Job | null = null
    if (marks.you > was.you) job = { kind: 'ink', key: `ink:you:${marks.you}`, at: marks.you - 1, line: marks.you < 5 ? `Your trade ${marks.you} of 5, inked on my rail. ${5 - marks.you} more, then I write your strategy.` : 'Your fifth trade, inked on my rail. Next I write your strategy.' }
    else if (marks.calls > was.calls) job = { kind: 'ink', key: `ink:calls:${marks.calls}`, at: 4 + marks.calls, line: marks.calls < 5 ? `Call ${marks.calls} of 5 closed, inked. ${5 - marks.calls} more, then I can ask you first.` : 'Five calls closed, inked. I can ask you first now.' }
    else if (marks.yes > was.yes) job = { kind: 'ink', key: `ink:yes:${marks.yes}`, at: 9 + marks.yes, line: marks.yes < 3 ? `Yes ${marks.yes} of 3, inked. ${3 - marks.yes} more, then I can trade on my own, inside your limits.` : 'Three yeses, inked. I can trade on my own now, inside your limits.' }
    if (!job) return
    const jobs: Job[] = [job, { kind: 'park', key: 'park' }]
    // After whatever it is doing (the run-back, a trade's first measurements, a level it is redrawing), never over it.
    void machine.idle().then(() => machine.run(jobs)).then(resume)
  }, [marksKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const liqReady = Boolean(liqKey) && liqShown === liqKey
  return useMemo(() => ({ machine, liqReady }), [machine, liqReady])
}
