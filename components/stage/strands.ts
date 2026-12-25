import type { Strand, Strands } from '@/lib/client/agent'
import type { ClimbIn } from './climb'
import type { By, Id, LoopIn, RingIn } from './ring/ring'

/** A loop's id says whose trade it is, as the trades' own addresses do: y12 is yours, p34 its practice, r56 its real one. */
export type Kind = 'y' | 'p' | 'r'
export const idOf = (kind: Kind, id: number | string): Id => `${kind}${id}`

export const byClose = (a: LoopIn, b: LoopIn) => (a.closed ?? 0) - (b.closed ?? 0)

/** The ring of an example or a public agent, which comes as strands alone, oldest first. */
export function ringOfStrands(key: string, s: Strands, pot: number, trading = false): RingIn {
  const loops = (l: Strand[], kind: Kind, by: By) => l.map((q, i): LoopIn => ({ id: idOf(kind, i + 1), by, path: q.path, closed: q.at * 1000 }))
  return { key, loops: [...loops(s.you, 'y', 'you'), ...loops(s.agent, 'p', 'agent'), ...loops(s.real, 'r', 'agent')].sort(byClose), pot, trading }
}

/** Its climb, from the same strands: a step for each practice trade that counts, the newest of them. */
export function climbOfStrands(s: Strands, steps: number[]): ClimbIn {
  const n = s.agent.length
  const counts = steps.slice(Math.max(0, steps.length - n))
  return { yours: s.you.map((_, i) => idOf('y', i + 1)), steps: counts.map((pot, i) => ({ id: idOf('p', n - counts.length + i + 1), pot })) }
}
