import { claim, heardOf, named, setHeard, withName, type Heard } from '@/components/app/ended'
import { news } from '@/components/ui/tell'
import type { CancelledAtPrice, RealAtPrice } from '@/lib/client/real'
import { fateOf } from './fate'
import type { Draft } from './order'
import { createSent } from './sent'

/**
 * Cancelling an order of yours that waits at a price: for good, or to have it back in your hand and change it. The answer
 * takes seconds, and it can be that nobody knows yet: then your account says how it ended, and what you asked for is still
 * done, as long as you're there. The order can also fill in that very moment, and then that's what you hear.
 */
export type Then = 'leave' | 'change'
type Ask = {
  then: Then
  id: number
  /** It's over, as the answer or as your account has it: whichever comes first does what you asked for. */
  over: (is: Heard['is'], words: string) => void
  /** Nobody waits for it any more: what becomes of it is said at the top, like any other's. */
  release: () => void
}

const NOT = 'It wasn’t cancelled. Try again.'
/** Part of it is a trade by now, and no button for the rest stands beside that. */
const NOT_THE_REST = 'The rest wasn’t cancelled, so it can still fill.'
/** Nobody answered. The buttons wait for your account, so there's nothing to try again yet. */
const NO_ANSWER = 'Nobody has answered yet. Your account will show whether it’s cancelled.'
/** A cancel that nobody answered for is at the server by then, or it never gets there (ms). */
const SETTLES = 3_000

/**
 * The page you're on: its market, the orders there, and what puts one back into your hand. An answer can take seconds, and by
 * then it can be another market or page, or the same one come back: it's asked when the answer is there.
 */
export function createPage() {
  let now: { at: string; list: RealAtPrice[]; take: (d: Draft, was: string) => boolean } | null = null
  return {
    is: (page: NonNullable<typeof now>) => void (now = page),
    left: (at: string) => void (now?.at === at && (now = null)),
    here: (at: string) => now?.at === at,
    /** Whether it's in your hand there now. Not when another one waits there meanwhile, made on another device: it would only stand in front of that. */
    take: (at: string, it: Pick<RealAtPrice, 'id' | 'symbol'>, d: Draft, was: string) =>
      now?.at === at && !now.list.some(x => x.symbol === it.symbol && x.id !== it.id && x.endedAt == null && !heardOf(x.id)) && now.take(d, was),
  }
}

export function createCancels(say: typeof news = news) {
  const asks = createSent<Ask>(say)
  const keyOf = (id: number) => `at:${id}`
  return {
    asks,
    keyOf,
    /**
     * `here`: whether you're still at that order's market. `onChange` puts it into your hand, and says whether it could;
     * `was` is what's said when it's put away again without having been sent.
     */
    async run(it: RealAtPrice, then: Then, o: { cancel: (id: number) => Promise<CancelledAtPrice>; here: () => boolean; onChange: (d: Draft, was: string) => boolean }) {
      const key = keyOf(it.id)
      if (asks.all()[key]?.is === 'going') return
      const over: Ask['over'] = (is, words) => {
        release()
        if (heardOf(it.id)) return
        setHeard(it.id, is, words)
        const here = o.here()
        const bought = is === 'filled' || is === 'part'
        // The order is in your hand before the one that waited goes from the page, so nothing else shows between them.
        const inHand = !bought && then === 'change' && here && o.onChange({ side: it.side, amount: it.marginUsd, lev: it.leverage, stop: it.stop, target: it.target, at: it.price }, `${named(it)} is ${is === 'cancelled' ? 'cancelled' : 'over'}, so nothing waits there now.`)
        // You asked for it, and it's plain to see in front of you: then there's nothing to say.
        if (is !== 'cancelled' || !(inHand || (then === 'leave' && here))) say(withName(it.symbol, words), bought ? 'ok' : 'plain')
        setTimeout(() => asks.forget(key))
      }
      const release = claim(x => x.id === it.id && (over(x.is, x.words), true))
      const mine = asks.send(key, { of: key, symbol: it.symbol, then, id: it.id, over, release })
      try {
        const { became, words } = await o.cancel(it.id)
        // Nobody knows yet: from here on your account says it.
        if (became === 'leaving') mine.unsure(words)
        else over(became, words)
      } catch (e) {
        if (heardOf(it.id)) return
        const words = e instanceof Error && e.message ? e.message : NOT
        if (fateOf(words) === 'unknown') return mine.unsure(/^(Nacvik didn’t answer|Request failed)/.test(words) ? NO_ANSWER : words)
        release()
        mine.refused(words)
      }
    },
    /** What your account says now of the ones whose cancel nobody answered for. `askedAt`: when this reading was asked for (ms). */
    read(list: RealAtPrice[], askedAt: number) {
      for (const [key, s] of Object.entries(asks.all())) {
        if (s.is !== 'going' || s.ended == null) continue
        const it = list.find(x => x.id === s.id)
        if (it?.endedAt != null) s.over(it.is, it.words)
        else if (askedAt < s.ended + SETTLES || it?.is === 'leaving') continue
        else {
          s.release()
          // It waits as before. One that isn't listed was over long ago, or it's somebody else's account by now.
          if (it) asks.about(key, s).refused(it.filled > 0 ? NOT_THE_REST : NOT)
          else asks.forget(key)
        }
      }
    },
  }
}
