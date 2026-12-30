import { cameWords, chartBy, chartKey, type ChartKey, type ChartSetup } from '@/lib/agent/chartsetup'
import { OWN_MS, shownTarget, type Own } from '@/lib/agent/own'
import { cameUp, strategyUp, type CameUp, type WentUp } from '@/lib/agent/read'
import { readySetup } from '@/lib/agent/readymade'
import { db, keeps, now } from '@/lib/db'
import { formingAt } from '@/lib/markets/history'
import { withPriority } from '@/lib/markets/pacbudget'
import { ensurePush, notify, pushCount, studyNotice, typedNotice, withdrawStudy } from '@/lib/push/notify'
import { sameWords, typedKey, typedTf, type TypedKey } from './alertplace'
import { HERE, isHere } from './here'
import { byYourRules, forgetTyped, keepTyped, pairsIn, printOf, typedOf, typedTable, type Typed } from './typedalerts'

/**
 * Alerts on a setup from your chart: switch an indicator on, press "Alert me", and your devices tell you every time it comes
 * up ("SOL: the 9 EMA crossed above the 21"). Free, and no wallet is needed, like the price alerts beside them (./alerts.ts).
 *
 * What it waits for is the setup your agent would trade from that same indicator (lib/agent/chartsetup.ts), read on the
 * same closed candles by the same code. So one never says something the agent wouldn't have seen, and handing it over
 * afterwards changes nothing but who takes the trade. It's on until thirty days after you last opened Nacvik there.
 *
 * One on a strategy you typed (./typedalerts.ts) stands beside them, and says when that one would go in.
 *
 * The web app keeps them; the engine (engine/main.ts) looks once after each 15-minute candle, and once for all who wait for
 * the same setup.
 */

/** `told`: when it last came up, by its candle's close (Unix seconds), and `side` which way. */
export type SetupAlert = { key: ChartKey; at: number; until: number; told: number | null; side: 'long' | 'short' | null }
/** A pair a strategy you typed came up on: when it last did there, by that candle's close (Unix seconds), and which way. */
export type Came = { on: string; at: number; side: 'long' | 'short' }
/** One on a strategy you typed: what it says of itself, the pairs it waits on, and what came up on them. */
export type TypedAlert = Omit<SetupAlert, 'key'> & { key: TypedKey; says: string; pairs: string[]; came: Came[] }

/** At once. */
export const MAX_SETUPS = 10
export const SETUP_DAYS = 30
/** Everybody's together, those with a wallet and those without each, as for the prices. */
export const MAX_TOGETHER = 20_000
/** Different strategies somebody typed, the same way: each is worked out by itself after every candle, on every pair of its. */
export const MAX_TYPED = 400
const KEEP_SEC = 30 * 86_400

let ready = false
export function setupTable() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS setup_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner TEXT NOT NULL,
      key TEXT NOT NULL,
      at INTEGER NOT NULL,
      until INTEGER NOT NULL,
      told INTEGER,
      side TEXT,
      done INTEGER,
      how TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS setup_alerts_one ON setup_alerts (owner, key) WHERE done IS NULL;
    CREATE INDEX IF NOT EXISTS setup_alerts_standing ON setup_alerts (key) WHERE done IS NULL;
  `)
  // For one you typed: what came up on each of its pairs (an indicator's has its pair in its key), and when your words were read.
  const has = new Set((db().prepare('PRAGMA table_info(setup_alerts)').all() as { name: string }[]).map(c => c.name))
  for (const c of ['came TEXT', 'read_at INTEGER'])
    if (!has.has(c.split(' ')[0]))
      try {
        db().exec(`ALTER TABLE setup_alerts ADD COLUMN ${c}`)
      } catch (e) {
        // The web app and the engine share the file: the other one may add it first.
        if (!(e instanceof Error && /duplicate column/i.test(e.message))) throw e
      }
  typedTable()
  ready = keeps()
}

/** What you're waiting for, the oldest first. */
export function setupsOf(owner: string): (SetupAlert | TypedAlert)[] {
  setupTable()
  const rows = db().prepare('SELECT key, at, until, told, side, came FROM setup_alerts WHERE owner = ? AND done IS NULL AND until > ? ORDER BY id').all(owner, now()) as (SetupAlert & { came: string | null })[]
  const all: (SetupAlert | TypedAlert)[] = []
  for (const { came, ...a } of rows) {
    const key = typedKey(a.key)
    const x = key && typedOf(key)
    if (!key) all.push(a)
    else if (x) all.push({ ...a, key, says: x.strategy.headline ?? '', pairs: pairsIn(x.strategy), came: cameOf(came, x.strategy) })
  }
  return all
}
const cameOf = (came: string | null, s: Typed['strategy']): Came[] => (came ? (JSON.parse(came) as Came[]).filter(c => pairsIn(s).includes(c.on)) : [])
/** One and the same alert: by its key, and one you typed by its words, however they were read since. */
const sameOne = (a: string, b: string) => {
  const [x, y] = [typedKey(a), typedKey(b)]
  return x && y ? sameWords(x, y) : a === b
}
/** The one you have on these words. */
export const typedAlert = (owner: string, key: TypedKey): TypedAlert | null => setupsOf(owner).find((a): a is TypedAlert => sameOne(a.key, key)) ?? null
/** The ones a page may show as on: with no browser left that gets notices, none of them can reach you. */
export const setupsOn = (owner: string | null): (SetupAlert | TypedAlert)[] => (owner && pushCount(owner) ? setupsOf(owner) : [])

/** You opened a page: they go on for another thirty days from here. Written down once a day at most. */
export function keepSetups(owner: string, t = now()) {
  setupTable()
  const until = t + SETUP_DAYS * 86_400
  db().prepare('UPDATE setup_alerts SET until = ? WHERE owner = ? AND done IS NULL AND until > ? AND until < ?').run(until, owner, t, until - 86_400)
}

/** Ask for one. Asked for twice, it's still one. */
export const askSetup = (owner: string, s: ChartSetup, t = now()) => ask(owner, chartKey(s), t) as SetupAlert
/** The same for a strategy you typed. One that's on these words already goes by them as they were read now. */
export function askTyped(owner: string, x: Typed, t = now()): TypedAlert {
  setupTable()
  if (!pairsIn(x.strategy).length) throw new Error('There’s no pair in it to wait on.')
  return db()
    .transaction(() => {
      const had = followTyped(owner, x, t)
      if (had) return had
      const key = keepTyped(x, t)
      const all = db().prepare("SELECT COUNT(DISTINCT key) AS n FROM setup_alerts WHERE done IS NULL AND substr(key, 1, 6) = 'typed.' AND key != ? AND (substr(owner, 1, 5) = ?) = ?").get(key, HERE, isHere(owner) ? 1 : 0) as { n: number }
      if (all.n >= MAX_TYPED) throw new Error('There’s no room for more alerts on typed strategies right now. Try again later.')
      return ask(owner, key, t, x.read.strategy.at ?? t) as TypedAlert
    })
    .immediate()
}
/**
 * The same words were read anew: with no pair named they may mean other pairs today, or a rule of yours has changed. The
 * alert on them goes by this reading from here on, beginning with the newest candle. Null when there's none.
 */
export function followTyped(owner: string, x: Typed, t = now()): TypedAlert | null {
  setupTable()
  const key = printOf(x)
  return db()
    .transaction(() => {
      const a = typedAlert(owner, key)
      if (!a || !pairsIn(x.strategy).length) return null
      if (a.key !== key) {
        keepTyped(x, t)
        // One that has run out and wasn't tidied yet would stand in its way.
        end(owner, key, 'late', t)
        db().prepare('UPDATE setup_alerts SET key = ?, at = MAX(at, ?) WHERE owner = ? AND key = ? AND done IS NULL').run(key, (Math.floor(t / 900) - 1) * 900, owner, a.key)
        forgetTyped()
      }
      db().prepare('UPDATE setup_alerts SET read_at = ? WHERE owner = ? AND key = ? AND done IS NULL').run(x.read.strategy.at ?? t, owner, key)
      return typedAlert(owner, key)
    })
    .immediate()
}
function ask(owner: string, key: ChartKey | TypedKey, t: number, readAt: number | null = null) {
  setupTable()
  const mine = setupsOf(owner)
  if (!mine.some(a => a.key === key)) {
    if (mine.length >= MAX_SETUPS) throw new Error(`That’s ${MAX_SETUPS} setups you wait for. Cancel one ${typedKey(key) ? 'on Trade ' : ''}to add another.`)
    const all = db().prepare('SELECT COUNT(*) AS n FROM setup_alerts WHERE done IS NULL AND (substr(owner, 1, 5) = ?) = ?').get(HERE, isHere(owner) ? 1 : 0) as { n: number }
    if (all.n >= MAX_TOGETHER) throw new Error(isHere(owner) ? 'There’s no room for more alerts without a wallet right now. Connect one to set yours.' : 'There’s no room for more alerts right now. Try again later.')
    // One that has run out and wasn't tidied yet would stand in its way.
    end(owner, key, 'late', t)
    db().prepare('INSERT INTO setup_alerts (owner, key, at, until, read_at) VALUES (?, ?, ?, ?, ?)').run(owner, key, t, t + SETUP_DAYS * 86_400, readAt)
  }
  return setupsOf(owner).find(a => a.key === key)!
}

const end = (owner: string, key: string, how: 'off' | 'late', t: number) => db().prepare('UPDATE setup_alerts SET done = ?, how = ? WHERE owner = ? AND key = ? AND done IS NULL').run(t, how, owner, key).changes > 0
/** You took it back. A notice of it that hasn't gone out yet goes with it. */
export function dropSetup(owner: string, key: string, t = now()): boolean {
  setupTable()
  const one = (db().prepare('SELECT id, key FROM setup_alerts WHERE owner = ? AND done IS NULL').all(owner) as { id: number; key: string }[]).find(a => sameOne(a.key, key))
  if (!one || !end(owner, one.key, 'off', t)) return false
  withdrawStudy(owner, one.id)
  if (typedKey(key)) forgetTyped()
  return true
}

/** A wallet connected in a browser that had asked without one: they're the wallet's now, in the step its price alerts take (./alerts.ts). */
export function takeSetups(from: string, to: string) {
  if (!isHere(from) || from === to) return
  setupTable()
  const has = setupsOf(to)
  for (const { key } of setupsOf(from)) {
    if (has.some(a => sameOne(a.key, key))) {
      end(from, key, 'off', now())
      continue
    }
    // One of the wallet's that has run out and wasn't tidied yet would stand in its way.
    end(to, key, 'late', now())
    db().prepare('UPDATE setup_alerts SET owner = ? WHERE owner = ? AND key = ? AND done IS NULL').run(to, from, key)
  }
  forgetTyped()
}

// ---- the watch ----

/** Swappable, so tests can answer for the exchange. */
export const setupDeps = { cameUp, strategyUp }

/** The candle each setup was last looked at on, by its close. One you typed is looked at on each of its pairs. */
let looked = new Map<string, number>()
/** What one you typed has found on a pair at the newest candle, while its other pairs' candles are on their way. */
let found = new Map<string, { upto: number; came: WentUp[] }>()
/** So long they're waited for (ms), so one notice names every pair it came up on. Then it says what it has. */
const TOGETHER_MS = 120_000
/** The ones you typed that somebody waits for, as the watch has them. */
const typed = new Map<string, Typed | null>()
/** Pairs whose candles couldn't be had, and until when nobody asks for them again. One that's only late has a clock of its own (lib/markets/history.ts). */
let resting = new Map<string, number>()
const REST_MS = 30_000
let looking = false
let tidied = 0
/** The candle before which your own rules were last laid over what you typed. */
let ruled = 0
/** For tests: the watch as a fresh engine has it. */
export function forgetSetupWatch() {
  looked = new Map()
  found = new Map()
  typed.clear()
  resting = new Map()
  looking = false
  tidied = 0
  ruled = 0
}

/** Its conditions, as your agent has them. */
const owns = new Map<string, Own | null>()
function ownFor(key: ChartKey, { on }: ChartSetup): Own | null {
  const had = owns.get(key)
  if (had !== undefined) return had
  const own = readySetup(key, [{ id: `pac-${on}`, symbol: on, maxLeverage: 10 }]).read.strategy.own ?? null
  if (owns.size > 5_000) owns.clear()
  owns.set(key, own)
  return own
}

/** So many are told in one go, so the engine's other work never waits for a crowd. */
const AT_ONCE = 200
const breath = () => new Promise<void>(done => setImmediate(done))

/** It came up: everybody who had asked before that candle closed hears it once, a restart of the engine or not. */
async function tell(s: ChartSetup, c: CameUp): Promise<number> {
  const [key, at] = [chartKey(s), Math.floor(c.at / 1000)]
  const title = cameWords(s, c.side)
  let told = 0
  for (;;) {
    const n = db().transaction(() => {
      const hit = db()
        .prepare('UPDATE setup_alerts SET told = ?, side = ? WHERE id IN (SELECT id FROM setup_alerts WHERE key = ? AND done IS NULL AND until > ? AND at < ? AND (told IS NULL OR told < ?) LIMIT ?) RETURNING id, owner')
        .all(at, c.side, key, at, at, at, AT_ONCE) as { id: number; owner: string }[]
      for (const a of hit) notify(a.owner, studyNotice({ id: a.id, key, title, tf: s.tf, price: c.price, at, until: at + Math.max(3_600, OWN_MS[s.tf] / 1000) }))
      return hit.length
    }).immediate()
    told += n
    if (n < AT_ONCE) return told
    await breath()
  }
}

/**
 * The same for one you typed, with every pair it came up on at that candle. Each pair is news by itself: one whose candles
 * came later than the others' is told then, whatever the others have said since.
 */
async function tellTyped(key: TypedKey, x: Typed, at: number, came: (WentUp & { on: string })[]): Promise<number> {
  const lines = came.map(c => ({ ...c, target: shownTarget(x.strategy.own?.leave, c.price, c.target) }))
  let [told, last] = [0, 0]
  for (;;) {
    const some = db().transaction(() => {
      const them = db().prepare('SELECT id, owner, told, side, came FROM setup_alerts WHERE key = ? AND done IS NULL AND until > ? AND at < ? AND id > ? ORDER BY id LIMIT ?').all(key, at, at, last, AT_ONCE) as { id: number; owner: string; told: number | null; side: string | null; came: string | null }[]
      const hit = them.flatMap(a => {
        const had = cameOf(a.came, x.strategy)
        const its = lines.filter(c => !had.some(h => h.on === c.on && h.at >= at))
        return its.length ? [{ ...a, had, its }] : []
      })
      for (const { id, owner, told, side, had, its } of hit) {
        const all: Came[] = [...had.filter(h => !its.some(c => c.on === h.on)), ...its.map(c => ({ on: c.on, at, side: c.side }))]
        const newest = told == null || at >= told
        db().prepare('UPDATE setup_alerts SET told = ?, side = ?, came = ? WHERE id = ?').run(newest ? at : told, newest ? its[0].side : side, JSON.stringify(all), id)
        notify(owner, typedNotice({ id, key, at, until: at + Math.max(3_600, OWN_MS[typedTf(key)] / 1000), came: its }))
      }
      return { n: them.length, told: hit.length, last: them.at(-1)?.id ?? last }
    }).immediate()
    told += some.told
    last = some.last
    if (some.n < AT_ONCE) return told
    await breath()
  }
}

/** Rules of your own go over a strategy you typed, as they do when your agent trades it. Made or switched since you asked, the alert goes by them from the next candle on. */
async function byRules(t: number) {
  const all = db().prepare("SELECT owner, key, at, read_at FROM setup_alerts WHERE done IS NULL AND substr(key, 1, 6) = 'typed.' AND substr(owner, 1, 5) != ?").all(HERE) as { owner: string; key: string; at: number; read_at: number | null }[]
  for (const [i, a] of all.entries()) {
    try {
      const x = typedOf(a.key)
      const is = x && byYourRules(a.owner, x.words, { ...x.read, strategy: { ...x.read.strategy, at: a.read_at ?? a.at } })
      if (is && printOf(is) !== a.key) followTyped(a.owner, is, t)
    } catch (e) {
      // It keeps the rules it has, and everybody else's go on.
      console.error('typed rules', e instanceof Error ? e.message : e)
    }
    if (i % 25 === 24) await breath()
  }
}

/** Every few seconds, in the engine: a look at each setup somebody waits for, once after every 15-minute candle. Answers how many were told. */
export async function watchSetups(ms = Date.now()): Promise<number> {
  if (looking) return 0
  looking = true
  try {
    setupTable()
    const [d, t] = [db(), Math.floor(ms / 1000)]
    if (t - tidied > 300) {
      tidied = t
      d.prepare("UPDATE setup_alerts SET done = ?, how = 'late' WHERE done IS NULL AND until <= ?").run(t, t)
      // A browser without a wallet that turned them off, blocked them or was never there: nobody is left to hear it.
      ensurePush()
      d.prepare("UPDATE setup_alerts SET done = ?, how = 'off' WHERE done IS NULL AND substr(owner, 1, 5) = ? AND NOT EXISTS (SELECT 1 FROM push_subs s WHERE s.wallet = setup_alerts.owner)").run(t, HERE)
      d.prepare('DELETE FROM setup_alerts WHERE done < ?').run(t - KEEP_SEC)
      forgetTyped()
    }
    const newest = formingAt(ms)
    if (newest !== ruled) {
      ruled = newest
      await byRules(t)
    }
    const keys = (d.prepare('SELECT DISTINCT key FROM setup_alerts WHERE done IS NULL ORDER BY key').all() as { key: ChartKey }[]).map(r => r.key)
    const standing = new Set<string>(keys)
    for (const at of [looked, found, typed]) for (const id of at.keys()) if (!standing.has(id.split(' ')[0])) at.delete(id)
    // A pair whose candles aren't here yet isn't asked for once more for each setup on it.
    const wait = new Set<string>()
    let told = 0
    let wrong: unknown = null
    for (const key of keys) {
      const s = chartBy(key)
      const own = s && ownFor(key, s)
      if (!own || wait.has(s.on) || ms < (resting.get(s.on) ?? 0)) continue
      // After a restart, as far back as it would still be news: as long as its candle is the newest of its size, an hour at least.
      const from = looked.get(key) ?? newest - Math.max(3_600_000, OWN_MS[s.tf])
      if (from >= newest) continue
      const got = await withPriority('background', () => setupDeps.cameUp(s.on, own, from, ms)).catch(() => (resting.set(s.on, ms + REST_MS), null))
      if (!got) {
        wait.add(s.on)
        continue
      }
      try {
        for (const c of got.came) told += await tell(s, c)
        // Only now: what couldn't be said is said at the next look, and holds up none of the others.
        looked.set(key, got.upto)
      } catch (e) {
        wrong ??= e
      }
      await breath()
    }
    // The typed ones after all of those: each is worked out on several pairs, and nobody else waits for that.
    for (const key of keys.flatMap(k => typedKey(k) ?? [])) {
      const x = typed.get(key) ?? typedOf(key)
      typed.set(key, x)
      if (!x) continue
      const id = (on: string) => `${key} ${on}`
      const from = (on: string) => looked.get(id(on)) ?? newest - Math.max(3_600_000, OWN_MS[typedTf(key)])
      const due = pairsIn(x.strategy).filter(on => from(on) < newest)
      const late = (on: string) => wait.has(on) || ms < (resting.get(on) ?? 0)
      const soon = ms - newest < TOGETHER_MS
      if (!due.length || (soon && due.some(late))) continue
      for (const on of due) {
        if (late(on) || (found.get(id(on))?.upto ?? 0) >= newest) continue
        const got = await withPriority('background', () => setupDeps.strategyUp(on, x.strategy, from(on), ms)).catch(() => (resting.set(on, ms + REST_MS), null))
        if (got) found.set(id(on), got)
        else wait.add(on)
        await breath()
      }
      const here = due.flatMap(on => (found.has(id(on)) ? [{ on, ...found.get(id(on))! }] : []))
      if (soon && here.filter(g => g.upto >= newest).length < due.length) continue
      const at = new Map<number, (WentUp & { on: string })[]>()
      for (const { on, came } of here) for (const c of came) at.set(c.at, [...(at.get(c.at) ?? []), { ...c, on }])
      try {
        for (const [close, came] of [...at].sort(([a], [b]) => a - b)) told += await tellTyped(key, x, Math.floor(close / 1000), came)
        for (const { on, upto } of here) looked.set(id(on), upto), found.delete(id(on))
      } catch (e) {
        wrong ??= e
      }
    }
    if (wrong) throw wrong
    return told
  } finally {
    looking = false
  }
}
