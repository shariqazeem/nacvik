import { isDeepStrictEqual } from 'node:util'
import { db, event, now } from '@/lib/db'
import { lockAgent } from '@/lib/live/livetestof'
import { lessonsOf } from '@/lib/live/realtrades'
import { isGuest } from '@/lib/session'
import type { PastRun } from './backtest'
import { dropChange, takenOf } from './change'
import type { Around } from './around'
import { readWords } from './claude'
import { coached } from './coach'
import { inheritedOf, inheritedSnapshot, setKeep, tradesBy } from './inherit'
import { learn, type Strategy } from './learn'
import { timeOnly } from './own'
import { stillReading, testPastSoon, tryStrategy } from './past'
import { busyPairs } from './pairs'
import { scrub } from './public'
import { pairsFor, readySetup, setupDeps } from './readymade'
import { setupOf, wholeName, type SetupKey } from './setups'
import { step } from './steps'
import { draftOf, giveDraft, givenOf, saveDraft, setTaughtKeep, strategyOf, taughtOf, WORDS_MAX, type Taught, type TaughtRule } from './taught'
import { agentOf, fromTrades, relearn } from './trader'
import { forgetVerdicts } from './verdict'
import { byYourRules, printOf, type Typed } from '@/lib/typedalerts'

/**
 * Giving your agent a strategy in your own words (lib/agent/taught.ts turns the words into one): it reads them, shows
 * you every rule it will trade by, and tests them on the last 30 days before you decide. Once you give it, it trades by
 * your words: its practice counts from there, and real money waits until it says it's ready on them. One tap goes back
 * to the strategy from your trades.
 */

/** Where it reads words, pairs and past prices from; tests swap them. */
export const teachDeps = {
  readWords,
  pairs: () => setupDeps.all(),
  busy: busyPairs as () => Promise<Strategy['markets']>,
  test: tryStrategy,
}

/** Reads your words. Either the strategy it would trade, kept as a draft, or the one thing to add. */
export async function readStrategy(wallet: string, text: string, around: Around = {}): Promise<{ draft: Taught } | { ask: string }> {
  if (isGuest(wallet)) throw new Error('Connect your Solana wallet to give your agent a strategy.')
  const r = await readInto(text, wallet, undefined, around)
  return 'ask' in r ? r : { draft: saveDraft(wallet, r.words, r.read) }
}

/** Words into the strategy they describe, for a wallet or for a visitor with none (./tryout.ts). Nothing is kept here. `read`: how they're read, when it isn't by asking Claude each time. */
export async function readInto(text: string, wallet = '', read: typeof readWords = (...a) => teachDeps.readWords(...a), around: Around = {}): Promise<{ words: string; read: ReturnType<typeof strategyOf> } | { ask: string }> {
  // An address typed among the words goes no further: Claude never gets one.
  const words = scrub(text, wallet).replace(/\s+/g, ' ').trim()
  if (words.length < 6) throw new Error('Say when to go in, in a sentence or two.')
  if (words.length > WORDS_MAX) throw new Error(`Keep it to ${WORDS_MAX} characters.`)
  // Word for word a setup it comes with, or one from a chart: what that says is known.
  const its = setupOf(words)
  const pairs = its ? await pairsFor(its.key) : []
  if (its && pairs.length) return readySetup(its.key, pairs)
  const [all, busy] = await Promise.all([teachDeps.pairs(), teachDeps.busy()])
  if (!all.length) throw new Error('Pacifica didn’t answer with its pairs. Try again in a minute.')
  const d = await read(words, all.map(m => m.symbol), around)
  if (!d.ok) return { ask: d.ask.trim().slice(0, 160) || 'Say when to go in: a level, a dip in a trend, a breakout, or a turn in RSI.' }
  const said = strategyOf(d, all, busy.length ? busy : all, words, around)
  // Every condition it would go in on is one it can't read: there's nothing to give it yet, and it says why.
  if (said.strategy.entry === 'own' && !said.strategy.own) {
    const no = said.no ?? said.leftOut.find(x => x.why && x.what !== 'The hours' && x.what !== 'The days')
    return { ask: no ? `It can’t go in on “${no.what}”. ${no.why}` : 'Say when to go in: what has to happen on the chart.' }
  }
  // A time of the day has no direction of its own: with both, it would only ever go one way.
  if (said.strategy.entry === 'own' && timeOnly(said.strategy.own!) && said.strategy.sides.length > 1) return { ask: 'At a set time it goes one way: say if it buys or shorts.' }
  return { words, read: said }
}

/**
 * The rules you read before you give it: its own, with the rules you already made laid over them, as they will be when
 * it trades. A number one of your rules changed says so.
 */
export function shownRules(wallet: string, t: Pick<Taught, 'strategy' | 'rules'>): TaughtRule[] {
  const lines = coached(wallet, t.strategy, 'practice', { taken: false }).strategy.lines ?? []
  if (!lines.length) return t.rules
  return lines.map(l => {
    const key = l.key.replace(/^said-/, '')
    const r = t.rules.find(x => x.key === key)
    return r?.text === l.text ? r : { key, text: l.text, from: 'limit' as const, note: 'From a rule you already made.' }
  })
}

/** What you typed, for an alert on it: with your own rules over it, as its 30 days were tried. */
const typedIn = (wallet: string, t: Taught): Typed => byYourRules(wallet, t.words, { strategy: t.strategy, rules: t.rules, leftOut: t.leftOut })
export function draftTyped(wallet: string, id: number): Typed {
  const d = draftOf(wallet, id)
  if (!d) throw new Error('Read your words again first: this one is gone.')
  return typedIn(wallet, d)
}

/** What it would do by one, whenever it was read and however it's told. With no pair named it trades any: which were the busiest that day makes no other one of it. */
const trades = ({ at: _at, by: _by, v: _v, headline: _headline, lines: _lines, rules: _rules, markets, ...s }: Strategy) => ({ ...s, on: s.only ? markets.map(m => m.id).sort() : null }) // eslint-disable-line @typescript-eslint/no-unused-vars
/**
 * It trades by these very words already, just as they stand here: with no edit of yours over them, and with the same rules of
 * your own. One you made since you gave it goes over what it has, and steps aside for words you've typed anew.
 */
function inForce(wallet: string, t: Taught): boolean {
  const on = givenOf(wallet)
  return on != null && on.words === t.words && !takenOf(wallet) && isDeepStrictEqual(trades(typedIn(wallet, on).strategy), trades(typedIn(wallet, t).strategy))
}

/** What the screen shows of one: your words, and every rule it trades by, with the rules you already made laid over them. `alert`: what an alert on it goes by, if one is set. `on`: your agent trades by it already. */
export const shownTaught = (wallet: string, t: Taught) => ({ id: t.id, words: t.words, headline: t.strategy.headline ?? '', rules: shownRules(wallet, t), leftOut: t.leftOut, at: t.at, keep: t.keep, alert: printOf(typedIn(wallet, t)), on: inForce(wallet, t) })
/** An alert brought you back to your own words: they're your draft again. */
export const draftAgain = (wallet: string, x: Typed): Taught => saveDraft(wallet, x.words, x.read)

/** What a strategy it hasn't been given yet did on the last 30 days: the same test its own rules take. Null when it couldn't. */
export async function testDraft(wallet: string, id: number): Promise<PastRun | null> {
  const d = draftOf(wallet, id)
  if (!d) throw new Error('Read your words again first: this one is gone.')
  return teachDeps.test(wallet, d.strategy, { times: true }).catch(() => null)
}

/** Whether that test waits for prices from further back: they're being read, so the screen says so and asks again. */
export function draftReading(wallet: string, id: number): boolean {
  const d = draftOf(wallet, id)
  return d != null && stillReading(coached(wallet, d.strategy, 'practice', { taken: false }).strategy)
}

/**
 * What one it doesn't trade by now did there, and what it says of itself: the strategy from your trades, or the one passed
 * on to you. Null while there's none; its run is null when it couldn't be tried.
 */
export async function testOther(wallet: string, of: 'trades' | 'theirs'): Promise<{ run: PastRun | null; says: string | null } | null> {
  const s = of === 'trades' ? fromTrades(wallet) : (inheritedSnapshot(wallet)?.strategy ?? null)
  return s && { run: await teachDeps.test(wallet, s).catch(() => null), says: s.headline ?? null }
}

/** You pick one of the setups it comes with, or one from your chart (./readymade.ts): its words, on the pairs it was tried on, given as if you had typed them. */
export async function giveSetup(wallet: string, key: SetupKey): Promise<Taught> {
  if (isGuest(wallet)) throw new Error('Connect your Solana wallet to give your agent a setup.')
  // It's on already: its practice goes on from where it stands.
  const on = givenOf(wallet)
  if (on && setupOf(on.words)?.key === key) return on
  const pairs = await pairsFor(key)
  if (!pairs.length) throw new Error('Pacifica didn’t answer with its pairs. Try again in a minute.')
  const { words, read } = readySetup(key, pairs)
  return giveStrategy(wallet, saveDraft(wallet, words, read).id)
}

/** You give it: it trades by your words from now, starting with its practice. */
export function giveStrategy(wallet: string, id: number): Taught {
  if (isGuest(wallet)) throw new Error('Connect your Solana wallet to give your agent a strategy.')
  const d = draftOf(wallet, id)
  if (!d) throw new Error('Read your words again first: this one is gone.')
  // It's on already: its practice goes on from where it stands.
  if (inForce(wallet, d)) return givenOf(wallet)!
  const t = now()
  const { given, locked } = db()
    .transaction(() => {
      const given = giveDraft(wallet, id)
      // An edit or a change was made to the last strategy, and one passed on to you steps aside.
      dropChange(wallet)
      if (inheritedOf(wallet)?.keep === 'theirs') setKeep(wallet, 'mine')
      return { given, locked: lockAgent(wallet, t) }
    })
    .immediate()
  forgetVerdicts(wallet)
  const its = setupOf(given.words)
  const ev = event(wallet, 'agent_taught', `${its ? `You picked ${wholeName(its)} for your agent.` : 'You gave your agent a strategy in your own words.'} It practises it now: practice money, live prices.${locked ? ' It trades none of your money until it’s ready on it.' : ''}`)
  step(wallet, 'practice', 'learn', `${its ? `You picked ${wholeName(its)} for me.` : 'You gave me a strategy in your own words.'} I practise it now: practice money, live prices. I tell you when I’m ready on it.${locked ? ' Until then I trade none of your money.' : ''}`, { key: `e:${ev}` })
  relearn(wallet)
  testPastSoon(wallet)
  return given
}

/** Trade by your words, or by the strategy from your trades. Its practice counts from the switch. */
export function keepStrategy(wallet: string, keep: Taught['keep']): string {
  const taught = taughtOf(wallet)
  if (!taught) throw new Error('You haven’t given it a strategy yet.')
  /** "Breakout" for one it comes with, "your words" for one you typed. */
  const by = setupOf(taught.words)
  const its = by && wholeName(by)
  const t = now()
  // It trades by one passed on to you, and your own trades haven't written a strategy yet: there's nothing to go to.
  if (keep === 'trades' && tradesBy(wallet) === 'theirs') {
    const own = learn(lessonsOf(wallet))
    if (!own.strategy) throw new Error(`It writes your own strategy after ${own.needed} more of your trades. Until then it trades by ${inheritedOf(wallet)?.name ?? 'the one passed on to you'}’s.`)
  }
  const { moved, locked } = db()
    .transaction(() => {
      const was = tradesBy(wallet)
      setTaughtKeep(wallet, keep)
      // Your own, either way: one passed on to you steps aside.
      if (inheritedOf(wallet)?.keep === 'theirs') setKeep(wallet, 'mine')
      if (tradesBy(wallet) === was) return { moved: false, locked: false }
      dropChange(wallet)
      return { moved: true, locked: lockAgent(wallet, t) }
    })
    .immediate()
  if (!moved) return keep === 'given' ? `It trades ${its ?? 'by your words'} already.` : 'It trades by what it learned already.'
  forgetVerdicts(wallet)
  relearn(wallet)
  testPastSoon(wallet)
  const has = Boolean(agentOf(wallet)?.learned?.strategy)
  const text =
    (keep === 'given' ? `Back to ${its ?? 'the strategy you gave me'}. I practise it again.` : has ? 'Back to the strategy from your trades. I practise it again.' : 'I learn your strategy from your trades again. Until I have five of them, I practise the basics.') +
    (locked ? ' Until I’m ready on it I trade none of your money.' : '')
  step(wallet, 'practice', 'learn', text, { key: `taught:${keep}:${t}` })
  return keep === 'given' ? (its ? `It practises ${its} again.` : 'It trades by your words.') : has ? 'It trades by the strategy from your trades.' : 'It learns from your trades again.'
}
