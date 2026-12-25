import { notFound } from 'next/navigation'
import { example } from '@/lib/example'
import { KitLab } from './KitLab'

/** For looking at the frame and the kit while they're built. Not a page of the app: it answers 404 when it's live. */
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  // The example agent's own numbers, worked out here so that the server's page is the browser's.
  const { me } = example('ready')
  const its = me.agent.closed.map(t => t.pnl ?? 0)
  const each = (won: boolean) => its.filter(x => x > 0 === won).reduce((s, x, _, all) => s + Math.abs(x) / all.length, 0)
  const { trades, wins, pnl } = me.agent.stats
  return <KitLab view={(await searchParams).view ?? 'pieces'} its={{ trades, wins, pnl, won: each(true), lost: each(false), odds: Math.floor(me.readiness?.luck.pot ?? 0), rules: me.agent.learned?.strategy?.lines?.length ?? 0 }} />
}
