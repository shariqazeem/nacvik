import { Agent } from '@/components/screens/agent/Agent'
import { shared } from '@/lib/share'

export const metadata = shared({
  title: 'Your agent',
  headline: 'An AI agent for your setup',
  description: 'See every trade a setup would have made in the last 30 days, after fees, losses included. The agent practises it on live prices, and trades it for you once you unlock it.',
  path: '/agent',
})

/** Your agent: how far it is, what it does by which rules, and the button that hands it your money or takes it back. */
export default function Page() {
  return <Agent />
}
