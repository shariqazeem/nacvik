import { cameWords, chartBy, chartKey, type ChartKey, type ChartSetup } from '@/lib/agent/chartsetup'
import { OWN_MS, type Own } from '@/lib/agent/own'
import { cameUp, type CameUp } from '@/lib/agent/read'
import { readySetup } from '@/lib/agent/readymade'
import { db, keeps, now } from '@/lib/db'
import { formingAt } from '@/lib/markets/history'
import { withPriority } from '@/lib/markets/pacbudget'
import { ensurePush, notify, pushCount, studyNotice, withdrawStudy } from '@/lib/push/notify'
import { HERE, isHere } from './here'

/**
 * Alerts on a setup from your chart: switch an indicator on, press "Alert me", and your devices tell you every time it comes
 * up ("SOL: the 9 EMA crossed above the 21"). Free, and no wallet is needed, like the price alerts beside them (./alerts.ts).
 *
 * What it waits for is the setup your agent would trade from that same indicator (lib/agent/chartsetup.ts), read on the
 * same closed candles by the same code. So one never says something the agent wouldn't have seen, and handing it over
 * afterwards changes nothing but who takes the trade. It's on until thirty days after you last opened Nacvik there.
 *
 * The web app keeps them; the engine (engine/main.ts) looks once after each 15-minute candle, and once for all who wait for
 * the same setup.
 */

/** `told`: when it last came up, by its candle's close (Unix seconds), and `side` which way. */
export type SetupAlert = { key: ChartKey; at: number; until: number; told: number | null; side: 'long' | 'short' | null }

/** At once. */
export const MAX_SETUPS = 10
export const SETUP_DAYS = 30
/** Everybody's together, those with a wallet and those without each, as for the prices. */
export const MAX_TOGETHER = 20_000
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
  ready = keeps()
}

/** What you're waiting for, the oldest first. */
export function setupsOf(owner: string): SetupAlert[] {
  setupTable()
  return db().prepare('SELECT key, at, until, told, side FROM setup_alerts WHERE owner = ? AND done IS NULL AND until > ? ORDER BY id').all(owner, now()) as SetupAlert[]
}
/** The ones a page may show as on: with no browser left that gets notices, none of them can reach you. */
export const setupsOn = (owner: string | null): SetupAlert[] => (owner && pushCount(owner) ? setupsOf(owner) : [])

/** You opened a page: they go on for another thirty days from here. Written down once a day at most. */
export function keepSetups(owner: string, t = now()) {
  setupTable()
  const until = t + SETUP_DAYS * 86_400
  db().prepare('UPDATE setup_alerts SET until = ? WHERE owner = ? AND done IS NULL AND until > ? AND until < ?').run(until, owner, t, until - 86_400)
}

/** Ask for one. Asked for twice, it's still one. */
export function askSetup(owner: string, s: ChartSetup, t = now()): SetupAlert {
  setupTable()
  const key = chartKey(s)
  const mine = setupsOf(owner)
  if (!mine.some(a => a.key === key)) {
    if (mine.length >= MAX_SETUPS) throw new Error(`That’s ${MAX_SETUPS} indicators you wait for. Cancel one to add another.`)
    const all = db().prepare('SELECT COUNT(*) AS n FROM setup_alerts WHERE done IS NULL AND (substr(owner, 1, 5) = ?) = ?').get(HERE, isHere(owner) ? 1 : 0) as { n: number }
    if (all.n >= MAX_TOGETHER) throw new Error(isHere(owner) ? 'There’s no room for more alerts without a wallet right now. Connect one to set yours.' : 'There’s no room for more alerts right now. Try again later.')
    // One that has run out and wasn't tidied yet would stand in its way.
    end(owner, key, 'late', t)
    db().prepare('INSERT INTO setup_alerts (owner, key, at, until) VALUES (?, ?, ?, ?)').run(owner, key, t, t + SETUP_DAYS * 86_400)
  }
  return setupsOf(owner).find(a => a.key === key)!
}

const end = (owner: string, key: string, how: 'off' | 'late', t: number) => db().prepare('UPDATE setup_alerts SET done = ?, how = ? WHERE owner = ? AND key = ? AND done IS NULL').run(t, how, owner, key).changes > 0
/** You took it back. A notice of it that hasn't gone out yet goes with it. */
export function dropSetup(owner: string, key: string, t = now()): boolean {
  setupTable()
  const one = db().prepare('SELECT id FROM setup_alerts WHERE owner = ? AND key = ? AND done IS NULL').get(owner, key) as { id: number } | undefined
  if (!one || !end(owner, key, 'off', t)) return false
  withdrawStudy(owner, one.id)
  return true
}

/** A wallet connected in a browser that had asked without one: they're the wallet's now, in the step its price alerts take (./alerts.ts). */
export function takeSetups(from: string, to: string) {
  if (!isHere(from) || from === to) return
  setupTable()
  const has = new Set(setupsOf(to).map(a => a.key))
  for (const { key } of setupsOf(from)) {
    if (has.has(key)) {
      end(from, key, 'off', now())
      continue
    }
    // One of the wallet's that has run out and wasn't tidied yet would stand in its way.
    end(to, key, 'late', now())
    db().prepare('UPDATE setup_alerts SET owner = ? WHERE owner = ? AND key = ? AND done IS NULL').run(to, from, key)
  }
}

// ---- the watch ----

/** Swappable, so tests can answer for the exchange. */
export const setupDeps = { cameUp }

/** The candle each setup was last looked at on, by its close. */
let looked = new Map<string, number>()
/** Pairs whose candles couldn't be had, and until when nobody asks for them again. One that's only late has a clock of its own (lib/markets/history.ts). */
let resting = new Map<string, number>()
const REST_MS = 30_000
let looking = false
let tidied = 0
/** For tests: the watch as a fresh engine has it. */
export function forgetSetupWatch() {
  looked = new Map()
  resting = new Map()
  looking = false
  tidied = 0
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
    }
    const newest = formingAt(ms)
    const keys = (d.prepare('SELECT DISTINCT key FROM setup_alerts WHERE done IS NULL ORDER BY key').all() as { key: ChartKey }[]).map(r => r.key)
    const standing = new Set<string>(keys)
    for (const key of looked.keys()) if (!standing.has(key)) looked.delete(key)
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
    if (wrong) throw wrong
    return told
  } finally {
    looking = false
  }
}
