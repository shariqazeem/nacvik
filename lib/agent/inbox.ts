import { db } from '@/lib/db'
import { px } from '@/lib/client/format'
import type { Account, Answer, AnswerResult, Proposal } from '@/lib/client/agent'
import { isGuest } from '@/lib/session'
import { ensure as ensureLive } from '@/lib/live/store'
import { answerProposal, correctRealProposal, realProposals } from '@/lib/live/real'
import { correct } from './coach'
import { answerPractice, expirePractice, practiceProposals, REPLIES } from './proposals'
import { money, step } from './steps'

/**
 * What your agent asks, practice and real, as one list and one answer: place it, skip it, or coach it
 * (smaller, less leverage, wait for the trend). Practice proposals live in lib/agent/proposals.ts and real
 * ones in lib/live/real.ts; the screens use one card for both.
 */

export const ANSWERS: readonly Answer[] = ['place', 'skip', 'smaller', 'less-leverage', 'wait-trend']

/** Every proposal waiting for you, newest first. */
export function proposalsFor(wallet: string): Proposal[] {
  expirePractice(wallet)
  const practice = practiceProposals(wallet)
  const real = isGuest(wallet) ? [] : realProposals(wallet)
  return [...practice, ...real].sort((a, b) => b.at - a.at || b.id - a.id)
}

/** Your answer to one proposal. Errors are plain sentences. */
export async function answer(wallet: string, account: Account, id: number, ans: Answer): Promise<AnswerResult> {
  if (!Number.isInteger(id) || id <= 0) throw new Error('That proposal isn’t here anymore.')
  if (!ANSWERS.includes(ans)) throw new Error('Place it, skip it, or tell your agent what to change.')
  if (account === 'practice') return answerPractice(wallet, id, ans)
  if (account !== 'real') throw new Error('Say which account: practice or real.')
  if (isGuest(wallet)) throw new Error('Connect your Solana wallet for real money. Your practice comes with you.')
  ensureLive()
  const p = db().prepare('SELECT symbol, side, margin_usd, leverage, stop FROM live_proposals WHERE id = ? AND wallet = ?').get(id, wallet) as
    | { symbol: string; side: string; margin_usd: number; leverage: number; stop: number }
    | undefined
  if (!p) throw new Error('That proposal isn’t here anymore.')
  const ref = { proposalId: id, symbol: p.symbol }

  if (ans === 'place') {
    const res = await answerProposal(wallet, id, 'place')
    const fill = res?.fill != null ? `, filled at ${px(res.fill)}` : ''
    return { proposal: null, rule: null, reply: `Placed my ${p.symbol} ${p.side} on Pacifica: ${money(p.margin_usd)} at ${p.leverage}×${fill}, stop ${px(p.stop)}.`, placed: res ? { orderId: res.row } : null }
  }
  if (ans === 'skip' || ans === 'wait-trend') {
    await answerProposal(wallet, id, 'skip')
    if (ans === 'skip') return { proposal: null, rule: null, reply: REPLIES.skip(p.symbol), placed: null }
    const rule = correct(wallet, 'trend', 1, 'real')
    step(wallet, 'real', 'learn', 'You said wait for the trend, so I only trade with the 1-hour trend now.', { ref })
    return { proposal: null, rule, reply: REPLIES.waitTrend, placed: null }
  }
  const proposal = await correctRealProposal(wallet, id, ans)
  const rule = ans === 'smaller' ? correct(wallet, 'size', proposal.marginUsd, 'real') : correct(wallet, 'leverage', proposal.leverage, 'real')
  step(
    wallet,
    'real',
    'learn',
    ans === 'smaller' ? `You said too big, so I cut it to ${money(proposal.marginUsd)} and I’ll size the next ones the same.` : `You said too much leverage, so I took it to ${proposal.leverage}× and I’ll keep the next ones there.`,
    { ref },
  )
  return { proposal, rule, reply: ans === 'smaller' ? REPLIES.smaller(proposal.marginUsd) : REPLIES.lessLeverage(proposal.leverage), placed: null }
}
