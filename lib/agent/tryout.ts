import crypto from 'node:crypto'
import { cleanAnswers, hasLessons, lessonsStrategy } from '@/lib/course/start'
import { goesAfter } from '@/lib/forget'
import { isGuest } from '@/lib/session'
import type { Around } from './around'
import type { PastRun } from './backtest'
import type { WordsDraft } from './claude'
import { stillReading } from './past'
import { readInto, teachDeps } from './teach'
import { saveDraft, type LeftOut, type Taught, type TaughtRule } from './taught'
import type { TypedKey } from '@/lib/alertplace'
import { printOf, type Typed } from '@/lib/typedalerts'

/**
 * Trying it with no wallet: you type how you trade, you see every rule an agent would trade by, and what those rules did
 * on the last 30 days of prices. Nothing is stored unless you set an alert on it. What it read is held in this process for half an hour, under an id
 * only your browser was given; connect a wallet in that time and it becomes your agent's draft, as if you had typed it
 * signed in.
 */

type Held = { words: string; read: Extract<Awaited<ReturnType<typeof readInto>>, { words: string }>['read']; at: number; run?: Promise<PastRun | null> }
const held = new Map<string, Held>()
const KEEP_MS = 30 * 60_000
const MOST = 300

/** What a visitor sees of it: the rules, never an id of anything stored. `alert`: what an alert on it goes by, if one is set (lib/typedalerts.ts). */
export type Tried = { id: string; headline: string; rules: TaughtRule[]; leftOut: LeftOut[]; alert: TypedKey }

const GONE = 'Read your words again first: this one is gone.'
const mine = (id: string): Held => {
  const h = held.get(id)
  if (!h || Date.now() - h.at > KEEP_MS) {
    held.delete(id)
    throw new Error(GONE)
  }
  return h
}

/** What was read in a visitor's words, for whoever types the same ones that day over the same chart and by the same clock: each reading is a call to Claude. */
const known = new Map<string, { at: number; read: Promise<WordsDraft> }>()
const DAY_MS = 86_400_000
/** This address has had its readings for now. */
export class TooManyError extends Error {}
const onceADay = (words: string, pairs: string[], around: Around, may: () => boolean): Promise<WordsDraft> => {
  const [key, t] = [JSON.stringify([words.toLowerCase(), around.chart ?? null, around.ahead ?? null]), Date.now()]
  const hit = known.get(key)
  if (hit && t - hit.at < DAY_MS) return hit.read
  if (!may()) throw new TooManyError()
  for (const [k, x] of known) if (t - x.at >= DAY_MS || known.size >= MOST) known.delete(k)
  const read = teachDeps.readWords(words, pairs, { ...around, visitor: true })
  known.set(key, { at: t, read })
  goesAfter(known, key, DAY_MS)
  // One that couldn't be read is asked again the next time.
  read.catch(() => known.delete(key))
  return read
}

/** Reads a visitor's words: the strategy they describe, or the one thing to add. `may`: is there a reading left for them? Words known already take none. */
export async function tryWords(text: string, around: Around = {}, may = () => true): Promise<Tried | { ask: string }> {
  const r = await readInto(text, '', (words, pairs, by) => onceADay(words, pairs, by ?? {}, may), around)
  return 'ask' in r ? r : hold(r)
}
function hold({ words, read }: Pick<Held, 'words' | 'read'>): Tried {
  const t = Date.now()
  for (const [k, h] of held) if (t - h.at > KEEP_MS || held.size >= MOST) held.delete(k)
  const id = crypto.randomBytes(18).toString('base64url')
  held.set(id, { words, read, at: t })
  goesAfter(held, id, KEEP_MS)
  return { id, headline: read.strategy.headline ?? '', rules: read.rules, leftOut: read.leftOut, alert: printOf({ words, read, strategy: read.strategy }) }
}

/** What you tried, for an alert on it: from then on it's kept, with your words, until nobody waits for it any more. */
export const triedOf = (id: string): Typed => {
  const { words, read } = mine(id)
  return { words, read, strategy: read.strategy }
}
/** An alert brought you back to your own words: they're held again, as if they had just been read. */
export const tryAgain = (x: Typed): Tried & { words: string } => ({ ...hold(x), words: x.words })

/** Whether it waits for prices from further back first: they're being read, so ask again. */
export const tryReading = (id: string): boolean => stillReading(mine(id).read.strategy)

/** What it would have done on the last 30 days, after fees: worked out once however often it's asked. Null when it couldn't be. */
export function tryRun(id: string): Promise<PastRun | null> {
  const h = mine(id)
  h.run ??= teachDeps.test('', h.read.strategy, { times: true }).catch(() => null)
  // One that couldn't run is asked again the next time.
  void h.run.then(r => (r ? undefined : (h.run = undefined)))
  return h.run
}

/** The pair a visitor's trades are tested on when theirs can't be: the one the page opens on. */
const FIRST_PAIR = { id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }
const FRESH_MS = 15 * 60_000
const runs = new Map<string, { at: number; run: Promise<PastRun | null> }>()

/**
 * What a visitor's own practice trades say (lib/course/first.ts), on the last 30 days of the pair they traded: the
 * strategy an agent of theirs would start practising, tested the way every strategy is. The same answers give the same
 * test for a quarter of an hour, whoever asks. Null when there's nothing to test yet, or it couldn't be tested.
 */
export async function tryLessons(raw: unknown, market?: unknown): Promise<PastRun | null> {
  const a = cleanAnswers(raw)
  if (!hasLessons(a)) return null
  // Only a pair Pacifica has. Its price history is one page, read once for everybody (lib/markets/history.ts).
  const pair = (typeof market === 'string' && market !== FIRST_PAIR.id && (await teachDeps.pairs().catch(() => [])).find(p => p.id === market)) || FIRST_PAIR
  const key = JSON.stringify([pair.id, a.sides, a.lev, a.stopPct, a.risk, a.tool])
  const t = Date.now()
  const hit = runs.get(key)
  if (hit && t - hit.at < FRESH_MS) return hit.run
  for (const [k, r] of runs) if (t - r.at >= FRESH_MS || runs.size >= MOST) runs.delete(k)
  const run = teachDeps.test('', lessonsStrategy(a, [pair])).catch(() => null)
  runs.set(key, { at: t, run })
  // One that couldn't run is asked again the next time.
  void run.then(r => (r ? undefined : runs.delete(key)))
  return run
}

/** You connected: what you tried becomes your agent's draft, to give it or not. */
export function claimTry(wallet: string, id: string): Taught {
  if (!wallet || isGuest(wallet)) throw new Error('Connect your Solana wallet to give your agent a strategy.')
  const h = mine(id)
  held.delete(id)
  return saveDraft(wallet, h.words, h.read)
}
