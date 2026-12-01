'use client'

import Link from 'next/link'
import { MIN_TRADES } from '@/lib/agent/learn'
import { usd } from '@/lib/client/format'
import type { Me } from '@/lib/client/hooks'
import { useNow } from '../kit'
import { AgentRing, LearningRing } from './AgentMarks'
import { raceOf } from './AgentScreen'

/** Your agent in one line, under the trade: learning you, ready to start, or trading beside you. */
export function AgentStatus({ me }: { me: Me | undefined }) {
  const now = useNow(10_000)
  if (!me) return null
  const a = me.agent
  const learning = a.status === 'learning' || !a.learned?.strategy
  const done = Math.min(MIN_TRADES, a.learned?.trades ?? me.you.stats.trades)
  let icon = <LearningRing done={done} size={38} />
  let title = 'Your agent is learning you'
  let text = `${done} of ${MIN_TRADES} closed trades. It learns from every trade you close, wins and losses.`
  if (!learning && a.status === 'ready') {
    icon = <LearningRing done={MIN_TRADES} size={38} />
    title = 'Your strategy is ready'
    text = `Written from your ${a.learned?.trades ?? 0} trades. Start your agent and it trades it beside you.`
  } else if (!learning) {
    const r = raceOf(me, now)!
    icon = <AgentRing size={24} className="mx-[7px]" />
    title = a.status === 'paused' ? 'Your agent is paused' : 'Your agent is trading beside you'
    text = Math.abs(r.ahead) < 0.005 ? `Even so far · ${r.agentTrades} of its trades closed.` : r.ahead > 0 ? `It’s ${usd(r.ahead)} ahead of you · ${r.agentTrades} of its trades closed.` : `You’re ${usd(-r.ahead)} ahead of it · ${r.agentTrades} of its trades closed.`
  }
  return (
    <Link href="/agent" className="flex items-center gap-3.5 rounded-[20px] bg-paper-2 px-4 py-3.5 press">
      {icon}
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-[15px]">{title}</div>
        <div className="text-[13.5px] text-ink-2 leading-snug">{text}</div>
      </div>
      <span className="text-ink-3 text-[18px]">→</span>
    </Link>
  )
}
