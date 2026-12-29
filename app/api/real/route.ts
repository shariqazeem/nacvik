import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { justLooking, LOOKING } from '@/lib/open'
import { isGuest } from '@/lib/session'
import type { Side } from '@/lib/practice/math'
import type { AgentMode } from '@/lib/live/limits'
import { PacificaError } from '@/lib/live/pacifica'
import { cancelAtPrice, closeYours, endKey } from '@/lib/live/atpricewatch'
import { MarketDataError } from '@/lib/markets/pacifica'
import { BusyError, withPriority } from '@/lib/markets/pacbudget'
import { answerProposal, completeBind, completeBuilder, moveLine, ourWords, placeAtPrice, placeOrder, prepareBind, prepareBuilder, prepareWithdraw, realView, recordDeposit, setAgentMode, setMyLimits, startTest, stopTest, testPlan, withdraw } from '@/lib/live/real'

export const dynamic = 'force-dynamic'

/**
 * Real money on Pacifica (lib/live/real.ts). GET: everything the screens show, for whoever asks (signed
 * out, an old practice session, or a wallet). POST: one action at a time; every order goes through the
 * same server checks, whoever places it.
 */
export async function GET(req: NextRequest) {
  try {
    const view = await realView(signedIn(req))
    return json(justLooking() ? { ...view, copy: LOOKING } : view)
  } catch (e) {
    console.error('real view failed:', e instanceof Error ? e.message : e)
    return fail('Real money didn’t load. Try again.', 500)
  }
}

const num = (v: unknown) => (v == null || v === '' ? null : Number(v))

/**
 * Everything posted here is something you did: placing or closing a trade, approving, depositing, withdrawing.
 * Every Pacifica request inside it (the account and price checks before an order included) goes ahead of
 * screens and background reads, so a busy window never turns your tap away.
 */
export async function POST(req: NextRequest) {
  return withPriority('user', () => act(req))
}

async function act(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Connect your Solana wallet first.', 401)
  if (isGuest(wallet)) return fail('Connect your Solana wallet to trade.', 403)
  if (justLooking()) return fail(LOOKING, 403)
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  // Set up on a page of one wallet, sent once another one is signed in: nothing of it goes to that one's account.
  if (b.wallet != null && b.wallet !== wallet) return fail('You’re signed in with another wallet now, so nothing was sent. Look again, and then send it.', 409)
  try {
    switch (b.action) {
      case 'prepare-bind':
        return json(prepareBind(wallet, { declared: b.declared === true }))
      case 'bind':
        if (typeof b.signature !== 'string' || !b.timestamp || !b.expiryWindow) return fail('Approve in your wallet first.')
        await completeBind(wallet, b.signature, Number(b.timestamp), Number(b.expiryWindow), { declared: b.declared === true })
        return json({ ok: true })
      case 'prepare-builder':
        return json(prepareBuilder(wallet))
      case 'builder':
        if (typeof b.signature !== 'string' || !b.timestamp || !b.expiryWindow) return fail('Approve in your wallet first.')
        await completeBuilder(wallet, b.signature, Number(b.timestamp), Number(b.expiryWindow))
        return json({ ok: true })
      case 'order':
      case 'at-price': {
        const market = typeof b.market === 'string' ? b.market : ''
        if (!market.startsWith('pac-')) return fail('Real orders are for perp markets.')
        const ask = { symbol: market.slice(4), side: b.side as Side, marginUsd: Number(b.marginUsd), leverage: Number(b.leverage), stopPct: num(b.stopPct), targetPct: num(b.targetPct), stopPrice: num(b.stopPrice), targetPrice: num(b.targetPrice), log: b.log }
        if (b.action === 'at-price') return json(await placeAtPrice(wallet, { ...ask, price: Number(b.price) }))
        const res = await placeOrder(wallet, 'you', ask, { waitFill: true })
        return json({ orderId: res.orderId, fill: res.fill, check: { pacifica: res.check.pacifica, coingecko: res.check.coingecko, gap: res.check.gap } })
      }
      case 'cancel-at-price': {
        const id = Number(b.id)
        if (!Number.isInteger(id)) return fail('That order isn’t here any more.')
        return json(await cancelAtPrice(wallet, id))
      }
      case 'close':
        return json(await closeYours(wallet, typeof b.symbol === 'string' ? b.symbol : ''))
      case 'move': {
        const [symbol, stop, target] = [typeof b.symbol === 'string' ? b.symbol : '', num(b.stop), num(b.target)]
        if (stop == null && target == null) return fail('Pick a new price for your stop or your take profit.')
        const at = stop != null ? await moveLine(wallet, symbol, 'stop', stop) : null
        return json(target != null ? await moveLine(wallet, symbol, 'target', target) : at)
      }
      case 'agent-mode':
        setAgentMode(wallet, b.mode as AgentMode)
        return json({ ok: true })
      case 'live-test':
        if (b.go === 'plan') return json({ plan: await testPlan(wallet) })
        if (b.go !== 'start' && b.go !== 'stop') return fail('Start it or stop it.')
        return json({ test: b.go === 'start' ? await startTest(wallet) : stopTest(wallet) })
      case 'proposal': {
        const id = Number(b.id)
        if (!Number.isInteger(id)) return fail('That question isn’t here anymore.')
        if (b.answer !== 'place' && b.answer !== 'skip') return fail('Place it or skip this one.')
        const res = await answerProposal(wallet, id, b.answer)
        return json({ ok: true, ...(res ?? {}) })
      }
      case 'limits': {
        const want: Record<string, number> = {}
        for (const k of ['riskPct', 'maxLeverage', 'dailyPct'] as const) if (b[k] != null && Number.isFinite(Number(b[k]))) want[k] = Number(b[k])
        if (!Object.keys(want).length) return fail('Pick a limit to change.')
        return json(setMyLimits(wallet, want))
      }
      case 'take-back':
        return json({ ok: true, ...(await endKey(wallet)) })
      case 'deposit':
        recordDeposit(wallet, typeof b.tx === 'string' ? b.tx : '', Number(b.amount), { declared: b.declared === true })
        return json({ ok: true })
      case 'prepare-withdraw':
        return json(await prepareWithdraw(wallet, Number(b.amount)))
      case 'withdraw':
        return json(await withdraw(wallet, { amount: typeof b.amount === 'string' ? b.amount : '', timestamp: Number(b.timestamp), expiryWindow: Number(b.expiryWindow), signature: typeof b.signature === 'string' ? b.signature : '' }))
      default:
        return fail('Unknown action.')
    }
  } catch (e) {
    // Our own errors are sentences for the screen; anything else stays in the server log.
    if (ourWords(e)) return fail(e.message)
    if (e instanceof PacificaError) return fail(`The exchange had a problem: ${e.reason.replace(/[.\s]+$/, '')}. Try again in a moment.`, 502)
    if (e instanceof MarketDataError) return fail('The exchange didn’t answer. Try again in a moment.', 503)
    if (e instanceof BusyError) return fail('The exchange is busy for a moment. Try again in a few seconds.', 503)
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError' || /fetch failed/i.test(e.message))) return fail('The exchange didn’t answer. Try again in a moment.', 504)
    console.error('real action failed:', b.action, e instanceof Error ? e.message : e)
    return fail('Something went wrong on our side. Try again.', 500)
  }
}
