/**
 * What happened while you wrote a trade: the words you changed, the advice you took or kept, and the
 * reason you gave. Practice trades and Hard Day trades log it the same way, so your agent learns from
 * the leverage you backed off from and the warnings you kept, not only from how trades ended.
 */

export const BECAUSE = ['trend', 'level', 'dip', 'pump', 'after-loss', 'hunch'] as const
export type Because = (typeof BECAUSE)[number]

export type RawDraft = { edits?: { word?: string; from?: unknown; to?: unknown }[]; nudges?: { word?: string; action?: string }[]; because?: string }
export type Draft = { edits: { word: string; from: number | string | null; to: number | string | null }[]; nudges: { word: string; action: 'fix' | 'keep' }[]; because: Because | null }

const val = (x: unknown) => (typeof x === 'number' || typeof x === 'string' || x === null ? x : null)

export function cleanDraft(d: RawDraft | undefined | null): Draft | null {
  if (!d || typeof d !== 'object') return null
  const edits = (Array.isArray(d.edits) ? d.edits : []).slice(0, 30).map(e => ({ word: String(e.word ?? '').slice(0, 12), from: val(e.from), to: val(e.to) }))
  const nudges = (Array.isArray(d.nudges) ? d.nudges : []).slice(0, 10).map(n => ({ word: String(n.word ?? '').slice(0, 12), action: n.action === 'fix' ? ('fix' as const) : ('keep' as const) }))
  const because = BECAUSE.includes(d.because as Because) ? (d.because as Because) : null
  return { edits, nudges, because }
}
