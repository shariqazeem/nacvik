import { notFound } from 'next/navigation'
import { AgentLab } from './AgentLab'

/** The agent's page in the new frame, until /agent has it. Not a page of the app: it answers 404 when it's live. */
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <AgentLab />
}
