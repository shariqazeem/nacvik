'use client'

import { AgentPanel } from './AgentView'

/** The Agent tab: where your agent is on its way to trading for you, what it has learned, its strategy, today, and Ask. */
export function AgentPage() {
  return (
    <div className="px-4 lg:px-0 max-w-[760px] mx-auto pb-10" data-agent-page>
      <AgentPanel />
    </div>
  )
}
