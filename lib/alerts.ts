import { lineAt, marksReader } from '@/lib/agent/marks'
import { db, keeps, now } from '@/lib/db'
import { pacCandlesBetween, pacPrices } from '@/lib/markets/pacifica'
import { followCandles, onStreamMinute } from '@/lib/markets/pacstream'
import { alertNotice, endingNotice, ensurePush, notify, pushCount } from '@/lib/push/notify'
import { placeOf, sameMarket as same, samePlace, standsOn, type AlertPlace, type PriceAlert, type Spot } from './alertplace'
import { HERE, isHere } from './here'
import { keepSetups, setupTable, takeSetups } from './setupalerts'

/**
 * Price alerts: a level, a zone or a line you drew, and a notice on your devices when price gets there. Free, and no wallet
 * is needed: without one they belong to the browser that asked, by a random name that goes with its notifications, and once
 * a wallet connects there they go along to it (`takeAlerts`).
 *
 * One stands on its line and nowhere else: moved, it goes along, and without its line it's over (`drawn`). An account's
 * lines are kept here too, so app/api/marks does both in one step, whichever of your devices it was. A browser without a
 * wallet keeps its lines itself and tells app/api/alerts (lib/client/alerts.ts).
 *
 * One rings once, and then it's over. It rings for what the chart shows from the moment you asked: the mark price every few
 * seconds, and how far each minute has gone as Pacifica streams it, so a spike between two looks isn't missed. After a pause
 * of the engine the minutes in between are read once. The web app sets them, the engine (engine/main.ts) watches them.
 *
 * Everything you wait for is on until thirty days after you were last here (`keepAlerts`). A day before that your devices say so.
 */

export type { AlertPlace, PriceAlert, Spot } from './alertplace'
export { isHere, newHere } from './here'
type Row = PriceAlert & { owner: string }

/** At once, for everybody. TradingView's free plan has three. */
export const MAX_ALERTS = 50
/** Everybody's together, those with a wallet and those without each: the engine reads every one of them every few seconds, beside real orders. */
export const MAX_TOGETHER = 20_000
export const ALERT_DAYS = 30
/** Longer than this without a look (seconds), and the minutes in between are read. */
export const GAP_SEC = 10
/** Further back than this nothing is read after a pause. */
const OLD_SEC = 12 * 3_600
/** What's over is kept this long. */
const KEEP_SEC = 30 * 86_400
/** An account's alert without its line is over after this long (`endOrphans`). */
const LOOSE_SEC = 86_400

/** Swappable, so tests can answer for the exchange. */
export const alertDeps = {
  /** Each market's price, and when it was that (ms): by the exchange's clock, unless that's off. */
  prices: async (): Promise<Map<string, { price: number; at: number }>> => {
    const all = await pacPrices()
    const t = Date.now()
    return new Map([...all].map(([symbol, p]) => [symbol, { price: p.mark, at: Math.abs(t - p.at) < 60_000 ? p.at : t }]))
  },
  /** The minutes from one second to another, each with its high and low. */
  minutes: (symbol: string, from: number, to: number): Promise<{ ts: number; h: number; l: number }[]> => pacCandlesBetween(symbol, '1m', from * 1000, to * 1000, 'background'),
  follow: (symbol: string): void => followCandles(symbol, '1m'),
}

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS price_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner TEXT NOT NULL,
      symbol TEXT NOT NULL,
      kind TEXT NOT NULL,
      price REAL NOT NULL,
      price2 REAL,
      t1 INTEGER,
      t2 INTEGER,
      side TEXT NOT NULL,
      was REAL NOT NULL,
      at INTEGER NOT NULL,
      until INTEGER NOT NULL,
      done INTEGER,
      how TEXT,
      hit REAL,
      loose INTEGER
    );
    CREATE INDEX IF NOT EXISTS price_alerts_standing ON price_alerts (symbol) WHERE done IS NULL;
    CREATE INDEX IF NOT EXISTS price_alerts_by_owner ON price_alerts (owner, symbol);
    CREATE TABLE IF NOT EXISTS price_alerts_seen (id INTEGER PRIMARY KEY CHECK (id = 1), at INTEGER NOT NULL);
  `)
  ready = keeps()
}

const COLS = 'id, symbol, kind, price, price2, t1, t2, side, was, at, until'
const priced = (p: unknown): p is number => typeof p === 'number' && Number.isFinite(p) && p > 0
const moment = (t: unknown): t is number => typeof t === 'number' && Number.isInteger(t) && t > 1_000_000_000 && t < 10_000_000_000

/** The price it waits for at a moment: where a line is by then. null once a falling line has left the prices there are. */
export const goalAt = (a: Pick<PriceAlert, 'kind' | 'price' | 'price2' | 't1' | 't2'>, sec: number): number | null => (a.kind === 'trend' ? lineAt(a, sec) : a.price)

function shaped(p: AlertPlace): Pick<PriceAlert, 'kind' | 'price' | 'price2' | 't1' | 't2'> {
  if (!priced(p.price)) throw new Error('An alert needs a price.')
  if (p.kind === 'level' || p.kind === 'zone') return { kind: p.kind, price: p.price, price2: null, t1: null, t2: null }
  if (p.kind !== 'trend') throw new Error('An alert stands on a level, a zone or a line.')
  if (!priced(p.price2) || !moment(p.t1) || !moment(p.t2) || p.t1 === p.t2) throw new Error('A line needs two points on the chart.')
  // In time order, the way the mark itself is kept (lib/agent/marks.ts).
  return p.t1 < p.t2 ? { kind: 'trend', price: p.price, price2: p.price2, t1: p.t1, t2: p.t2 } : { kind: 'trend', price: p.price2, price2: p.price, t1: p.t2, t2: p.t1 }
}

/** What you're waiting for: on one market, or on all of them. */
export function alertsOf(owner: string, symbol?: string): PriceAlert[] {
  table()
  const all = db().prepare(`SELECT ${COLS} FROM price_alerts WHERE owner = ? AND done IS NULL AND until > ? ORDER BY id`).all(owner, now()) as PriceAlert[]
  return symbol ? all.filter(a => same(a.symbol, symbol)) : all
}
/** The ones a page may show a bell for: with no browser left that gets notices, none of them can ring. */
export const ringing = (owner: string | null, symbol?: string): PriceAlert[] => (owner && pushCount(owner) ? alertsOf(owner, symbol) : [])

/** A market as the exchange spells it, and its price; null when that can't be read in `ms`. */
export async function priceNow(symbol: string, ms = 8_000): Promise<{ symbol: string; price: number } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const all = await Promise.race([alertDeps.prices().catch(() => null), new Promise<null>(done => (timer = setTimeout(done, ms, null)))]).finally(() => clearTimeout(timer))
  const [found] = [...(all ?? [])].filter(([s]) => same(s, symbol))
  return found && priced(found[1].price) ? { symbol: found[0], price: found[1].price } : null
}

/** You opened a page that shows them: all that you wait for goes on for another thirty days from here. Written down once a day at most. */
export function keepAlerts(owner: string, t = now()) {
  table()
  const until = t + ALERT_DAYS * 86_400
  db().prepare('UPDATE price_alerts SET until = ? WHERE owner = ? AND done IS NULL AND until > ? AND until < ?').run(until, owner, t, until - 86_400)
  keepSetups(owner, t)
}
/**
 * Whoever hasn't been here since hears a day before what they wait for ends: opening Nacvik is enough to keep it on. Said once
 * for all of it: what you set in one visit ends minutes or hours apart, and one of them may ring before that.
 */
function sayEnding(t: number) {
  setupTable()
  ensurePush()
  const said = db().prepare("SELECT 1 FROM push_outbox WHERE wallet = ? AND substr(key, 1, 5) = 'ends:' AND at > ?")
  const standing = (of: string) => `SELECT owner, until FROM ${of} WHERE done IS NULL AND until > ?`
  const soon = db()
    .prepare(`SELECT owner, MIN(until) AS until, COUNT(*) AS n FROM (${standing('price_alerts')} UNION ALL ${standing('setup_alerts')}) GROUP BY owner HAVING MIN(until) <= ?`)
    .all(t, t, t + 86_400) as { owner: string; until: number; n: number }[]
  for (const { owner, until, n } of soon) if (!said.get(owner, t - 2 * 86_400)) notify(owner, endingNotice({ until, n, at: t }))
}

/** Which way price has to go, or why there's nothing to wait for. */
function sideOf(symbol: string, shape: Parameters<typeof goalAt>[0], price: number, t: number): 'up' | 'down' {
  const goal = goalAt(shape, t)
  if (goal == null) throw new Error('That line has run out of the chart. Draw it again.')
  if (Math.abs(goal / price - 1) < 1e-4) throw new Error(`${symbol} is there right now.`)
  return goal < price ? 'down' : 'up'
}

/** Set one. `price`: where the market is now. Asked for twice, it's still one. */
export function setAlert(owner: string, symbol: string, place: AlertPlace, price: number, t = now()): PriceAlert {
  table()
  const s = symbol.trim()
  const shape = shaped(place)
  const mine = alertsOf(owner)
  const had = mine.find(a => same(a.symbol, s) && samePlace(a, shape))
  if (had) return had
  const side = sideOf(s, shape, price, t)
  if (mine.length >= MAX_ALERTS) throw new Error(`That’s ${MAX_ALERTS} alerts. Cancel one to set another.`)
  const all = db().prepare('SELECT COUNT(*) AS n FROM price_alerts WHERE done IS NULL AND (substr(owner, 1, 5) = ?) = ?').get(HERE, isHere(owner) ? 1 : 0) as { n: number }
  if (all.n >= MAX_TOGETHER) throw new Error(isHere(owner) ? 'There’s no room for more alerts without a wallet right now. Connect one to set yours.' : 'There’s no room for more alerts right now. Try again later.')
  const { lastInsertRowid } = db()
    .prepare('INSERT INTO price_alerts (owner, symbol, kind, price, price2, t1, t2, side, was, at, until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(owner, s, shape.kind, shape.price, shape.price2, shape.t1, shape.t2, side, price, t, t + ALERT_DAYS * 86_400)
  return alertsOf(owner, s).find(a => a.id === Number(lastInsertRowid))!
}

/** The ones on a mark. */
const on = (owner: string, symbol: string, m: Spot) => alertsOf(owner, symbol).filter(a => standsOn(a, m))
/** 'off': you took it back. 'gone': its line went, and an undo brings both back. */
const end = (id: number, how: 'off' | 'gone', t: number) => db().prepare('UPDATE price_alerts SET done = ?, how = ? WHERE id = ? AND done IS NULL').run(t, how, id).changes === 1

/** You took back the one on this mark. */
export const dropAlert = (owner: string, symbol: string, m: Spot, t = now()): boolean => on(owner, symbol, m).filter(a => end(a.id, 'off', t)).length > 0

const edges = (m: Spot) => [Math.min(m.price, m.price2 ?? m.price), Math.max(m.price, m.price2 ?? m.price)]
/** The edge of a zone it stood at, where that is now. */
const sameEdge = (a: PriceAlert, was: Spot, is: Spot): AlertPlace => {
  const [lo, hi] = edges(was)
  return { kind: 'zone', price: edges(is)[Math.abs(a.price - hi) < Math.abs(a.price - lo) ? 1 : 0] }
}

/** The ones that ended with this mark a day ago at most, the newest first. */
const gone = (owner: string, symbol: string, m: Spot, t: number) =>
  (db().prepare(`SELECT ${COLS} FROM price_alerts WHERE owner = ? AND how = 'gone' AND done > ? AND until > ? ORDER BY done DESC, id DESC`).all(owner, t - 86_400, t) as PriceAlert[]).filter(a => same(a.symbol, symbol) && standsOn(a, m))

/** Whether a change to a mark is about an alert at all: only then price is worth reading for it. */
export function concerns(owner: string, symbol: string, was: Spot | null, is: Spot | null, t = now()): boolean {
  table()
  return (was ? on(owner, symbol, was) : is ? gone(owner, symbol, is, t) : []).length > 0
}

/**
 * What you drew changed: moved (`was` and `is`), taken away (no `is`), or brought back by an undo (no `was`). Its alert goes
 * along, ends with it, or stands again. `others` is what stands on that chart now: an alert that another line holds too
 * stays. Without a price (it can't be read right now) the engine finds out which side it waits on. Answers with what there
 * is to say about it, if anything.
 */
export function drawn(owner: string, symbol: string, was: Spot | null, is: Spot | null, price: number | null, others: readonly Spot[] = [], t = now()): string | null {
  table()
  // In one step: one that rings this very moment has rung, and isn't set again by it.
  return db().transaction((): string | null => {
    if (!is) {
      if (was) for (const a of on(owner, symbol, was)) if (!others.some(m => standsOn(a, m))) end(a.id, 'gone', t)
      return null
    }
    if (!was && alertsOf(owner).length >= MAX_ALERTS) return null
    let say: string | null = null
    for (const a of was ? on(owner, symbol, was) : gone(owner, symbol, is, t).slice(0, 1)) {
      try {
        const place = placeOf(is, price) ?? (is.kind === 'zone' && price == null ? sameEdge(a, was ?? is, is) : null)
        if (!place) throw new Error(`${a.symbol} is in that zone right now.`)
        const shape = shaped(place)
        const side = price == null ? '?' : sideOf(a.symbol, shape, price, t)
        // Two at one place are one.
        if (alertsOf(owner, symbol).some(b => b.id !== a.id && samePlace(b, shape))) end(a.id, 'off', t)
        else
          db()
            .prepare('UPDATE price_alerts SET kind = ?, price = ?, price2 = ?, t1 = ?, t2 = ?, side = ?, was = ?, at = ?, done = NULL, how = NULL, loose = NULL WHERE id = ?')
            .run(shape.kind, shape.price, shape.price2, shape.t1, shape.t2, side, price ?? a.was, t, a.id)
      } catch (e) {
        // Price is at that very place: there's nothing left to wait for.
        end(a.id, 'off', t)
        say = `${(e as Error).message} Its alert is off.`
      }
    }
    return say
  }).immediate()
}

// ---- without a wallet ----

/**
 * A wallet connected in that browser: what it waited for is the wallet's now, and so is what rang a moment ago and is still
 * on its way. `lines`: what's drawn in that browser. One that stands on none of them, nor on a line of the account, had its
 * line moved or taken away without the server hearing of it: it's over, or it would ring at a place nobody sees. What it
 * waits for from its indicators goes along too (./setupalerts.ts).
 */
export function takeAlerts(from: string, to: string, lines: readonly (Spot & { symbol: string })[] | null = null) {
  if (!isHere(from) || from === to) return
  table()
  ensurePush()
  const d = db()
  d.transaction(() => {
    const has = alertsOf(to)
    const marksOf = marksReader()
    for (const a of alertsOf(from)) {
      if (has.some(b => same(b.symbol, a.symbol) && samePlace(a, b))) end(a.id, 'off', now())
      else if (lines && !lines.some(m => same(m.symbol, a.symbol) && standsOn(a, m)) && !marksOf(to, a.symbol).some(m => standsOn(a, m))) end(a.id, 'gone', now())
      else d.prepare('UPDATE price_alerts SET owner = ? WHERE id = ?').run(to, a.id)
    }
    d.prepare("UPDATE OR IGNORE push_outbox SET wallet = ? WHERE wallet = ? AND kind = 'alert' AND status IN ('pending', 'sending')").run(to, from)
    takeSetups(from, to)
  }).immediate()
}

/**
 * An account's alert on no line of its own: the browser it came from was closed before it brought the line along
 * (lib/client/marks.ts), or the account has no room for one more. It has a day to come, and then nobody could see what
 * still rings.
 */
function endOrphans(t: number) {
  const d = db()
  const marksOf = marksReader()
  d.transaction(() => {
    const note = d.prepare('UPDATE price_alerts SET loose = ? WHERE id = ?')
    const drawnOn = new Map<string, Spot[]>()
    for (const a of d.prepare(`SELECT ${COLS}, owner, loose FROM price_alerts WHERE done IS NULL AND substr(owner, 1, 5) != ?`).all(HERE) as (Row & { loose: number | null })[]) {
      const chart = `${a.owner} ${a.symbol}`
      const marks = drawnOn.get(chart) ?? marksOf(a.owner, a.symbol)
      drawnOn.set(chart, marks)
      if (marks.some(m => standsOn(a, m))) continue
      if (a.loose == null) note.run(t, a.id)
      else if (t - a.loose >= LOOSE_SEC) end(a.id, 'gone', t)
    }
  }).immediate()
}

// ---- the watch ----

let byPair = new Map<string, Row[]>()
/** The second each market's price was last compared. */
let last = new Map<string, number>()
/** Minutes nobody looked at, still to be read. */
let owed = new Map<string, { from: number; to: number }>()
/** When the stream last said how far a market's minute had gone. It does about once a second, whatever the market. */
let heard = new Map<string, number>()
/** Of the minute in which you asked: how far price had been by the first word of it after that. */
let begun = new Map<number, { at: number; ts: number; h: number; l: number }>()
let watching = false
let reading = false
/** After minutes that couldn't be read, not before this second. */
let again = 0
let noted = 0
let swept = 0
let tidied = 0
let rung = 0

/** For tests: the watch as a fresh engine has it. */
export function forgetWatch() {
  byPair = new Map()
  last = new Map()
  owed = new Map()
  heard = new Map()
  begun = new Map()
  watching = reading = false
  again = noted = swept = tidied = rung = 0
}

/** It got there: said once, and only if it's still the one that was compared (not taken back or moved a moment ago). To whoever it belongs to by now: a wallet may have connected since the last look. */
function ring(a: Row, t: number, metAt = t): boolean {
  const goal = goalAt(a, metAt) ?? a.price
  return db().transaction(() => {
    const hit = db().prepare("UPDATE price_alerts SET done = ?, how = 'told', hit = ? WHERE id = ? AND done IS NULL AND at = ? AND price = ? RETURNING owner").get(t, goal, a.id, a.at, a.price) as { owner: string } | undefined
    if (!hit) return false
    notify(hit.owner, alertNotice({ id: a.id, symbol: a.symbol, kind: a.kind, price: goal, was: a.was, asked: a.at, met: metAt, told: t }))
    rung++
    return true
  })()
}

const met = (a: Row, low: number, high: number, sec: number) => {
  const goal = goalAt(a, sec)
  return goal != null && (a.side === 'down' ? low <= goal : a.side === 'up' && high >= goal)
}
/** Its line was moved while no price could be read: it waits from here. */
function settle(a: Row, price: number, t: number) {
  const goal = goalAt(a, t)
  if (goal == null) return
  const side = goal < price ? 'down' : 'up'
  if (db().prepare("UPDATE price_alerts SET side = ?, was = ?, at = ? WHERE id = ? AND done IS NULL AND side = '?' AND at = ?").run(side, price, t, a.id, a.at).changes === 1) Object.assign(a, { side, was: price, at: t })
}

/**
 * One minute of a market, as far as it has gone, from the stream about once a second, or read afterwards. In the minute in
 * which you asked only what goes further than it had gone by then counts: what price did before that isn't what you wait for.
 */
export function onMinute(symbol: string, c: { ts: number; h: number; l: number }, t = now()) {
  const from = Math.floor(c.ts / 1000)
  for (const a of byPair.get(symbol) ?? []) {
    let { h, l } = c
    if (from < a.at) {
      if (from + 60 <= a.at) continue
      const had = begun.get(a.id)
      if (!had || had.at !== a.at || had.ts !== c.ts) {
        begun.set(a.id, { at: a.at, ts: c.ts, h, l })
        continue
      }
      if (h <= had.h) h = 0
      if (l >= had.l) l = Infinity
    }
    if (met(a, l, h, Math.max(from, a.at))) ring(a, t, Math.min(t, from + 60))
  }
}
/** Up to `to` nobody looked at this market's minutes from `from` on. */
const owe = (symbol: string, from: number, to: number) => void owed.set(symbol, { from: Math.max(Math.min(from, owed.get(symbol)?.from ?? from), to - OLD_SEC), to })
/** What the stream says of a minute. After a silence of its own, how far the ones in between went is read as well: the price alone, every few seconds, wouldn't show a spike. */
export function onStream(symbol: string, c: { ts: number; h: number; l: number }, t = now()) {
  const before = heard.get(symbol)
  heard.set(symbol, t)
  if (before != null && t - before > GAP_SEC) owe(symbol, before, t)
  onMinute(symbol, c, t)
}
onStreamMinute(onStream)

/** The minutes after a pause, one market after another, beside everything else. What can't be read now is asked for again half a minute later. */
async function readMissed(t: number) {
  if (reading || t < again) return
  reading = true
  try {
    for (const [symbol, gap] of [...owed]) {
      const { from, to } = gap
      try {
        for (const c of await alertDeps.minutes(symbol, Math.floor(from / 60) * 60, to)) onMinute(symbol, c)
        // Another gap may have come while this one was read.
        if (owed.get(symbol) === gap) owed.delete(symbol)
      } catch {
        // Half a minute from now, and the others before it: one that can't be read holds up none of them.
        const still = owed.get(symbol)
        owed.delete(symbol)
        if (still && t - to <= OLD_SEC) owed.set(symbol, still)
        again = t + 30
        return
      }
    }
  } finally {
    reading = false
  }
}

const seen = (): number | null => (db().prepare('SELECT at FROM price_alerts_seen WHERE id = 1').get() as { at: number } | undefined)?.at ?? null

/** Every few seconds, in the engine. Answers how many rang since the last look. */
export async function watchAlerts(t = now()): Promise<number> {
  if (watching) return 0
  watching = true
  try {
    table()
    const d = db()
    d.prepare("UPDATE price_alerts SET done = ?, how = 'late' WHERE done IS NULL AND until <= ?").run(t, t)
    if (t - tidied > 300) {
      tidied = t
      // A browser without a wallet that turned them off, blocked them or was never there: nobody is left to hear it.
      ensurePush()
      d.prepare("UPDATE price_alerts SET done = ?, how = 'off' WHERE done IS NULL AND substr(owner, 1, 5) = ? AND NOT EXISTS (SELECT 1 FROM push_subs s WHERE s.wallet = price_alerts.owner)").run(t, HERE)
      endOrphans(t)
      sayEnding(t)
      for (const [id, m] of begun) if (t - m.ts / 1000 > 120) begun.delete(id)
    }
    if (t - swept > 3_600) {
      swept = t
      d.prepare('DELETE FROM price_alerts WHERE done < ?').run(t - KEEP_SEC)
      // Without a wallet, a browser's address is kept for its alerts alone: a day after the last one is over, it goes.
      setupTable()
      const none = (of: string) => `NOT EXISTS (SELECT 1 FROM ${of} a WHERE a.owner = push_subs.wallet AND (a.done IS NULL OR a.done > ?))`
      d.prepare(`DELETE FROM push_subs WHERE substr(wallet, 1, 5) = ? AND at < ? AND ${none('price_alerts')} AND ${none('setup_alerts')}`).run(HERE, t - 86_400, t - 86_400, t - 86_400)
    }
    const all = d.prepare(`SELECT ${COLS}, owner FROM price_alerts WHERE done IS NULL ORDER BY id`).all() as Row[]
    byPair = new Map()
    for (const a of all) {
      const rows = byPair.get(a.symbol)
      if (rows) rows.push(a)
      else byPair.set(a.symbol, [a])
    }
    for (const known of [last, owed, heard]) for (const symbol of known.keys()) if (!byPair.has(symbol)) known.delete(symbol)
    if (all.length) {
      const prices = await alertDeps.prices()
      const before = seen()
      for (const [symbol, rows] of byPair) {
        alertDeps.follow(symbol)
        const p = prices.get(symbol)
        if (!p || !priced(p.price)) {
          // Nobody has looked at it since then, and that stays so until it has a price.
          if (!last.has(symbol)) last.set(symbol, before ?? t)
          continue
        }
        for (const a of rows) {
          // A price from before you asked: the web app may have seen a newer one by then.
          if (p.at < (a.at + 1) * 1000) continue
          if (a.side === '?') settle(a, p.price, t)
          else if (met(a, p.price, p.price, t)) ring(a, t)
        }
        // Since the last look, or since the engine last looked at anything at all; for what was asked later, since then.
        const from = Math.max(last.get(symbol) ?? before ?? t, rows.reduce((first, a) => Math.min(first, a.at), t))
        if (t - from > GAP_SEC) owe(symbol, from, t)
        last.set(symbol, t)
      }
      if (t - noted >= 20) {
        noted = t
        // Up to where everything has been looked at: stopped again, it goes on from there.
        d.prepare('INSERT INTO price_alerts_seen (id, at) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at').run(Math.min(t, ...[...owed.values()].map(gap => gap.from)))
      }
      if (owed.size) void readMissed(t)
    }
    const n = rung
    rung = 0
    return n
  } finally {
    watching = false
  }
}
