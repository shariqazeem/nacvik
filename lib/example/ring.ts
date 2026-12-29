import type { Strand, Strands } from '@/lib/client/agent'
import climb from './climb.json'
import ring from './ring.json'

/** The example agent (./index.ts) as its ring alone: every trade it's wound from, oldest first. Small enough for a first page. */
type Row = [string, number, number, number, number[]]
const strands = (l: Row[]): Strand[] => l.map(([symbol, side, at, pnl, path]) => ({ symbol, side: side > 0 ? 'long' : 'short', at, pnl, path }))
const rows = ring as unknown as Record<'yours' | 'its' | 'after', Row[]>

export const exampleRing: Strands = { you: strands(rows.yours), agent: strands(rows.its), real: strands(rows.after) }
/** Its odds after each of its practice trades, oldest first: the steps of its climb. */
export const exampleSteps: number[] = climb
