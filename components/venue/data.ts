import type { PositionView } from '@/lib/views'

/** The trade route answers with the stored row; this gives it the shape the account uses. */
export function asView(raw: Record<string, unknown>): PositionView {
  let context: Record<string, unknown> | null = null
  let note: unknown = null
  try {
    context = typeof raw.context === 'string' ? JSON.parse(raw.context) : ((raw.context as Record<string, unknown>) ?? null)
  } catch {}
  try {
    note = typeof raw.note === 'string' ? JSON.parse(raw.note) : (raw.note ?? null)
  } catch {}
  return { ...(raw as object), mark: null, upnl: null, context, note, why: (context?.why as string | undefined) ?? null } as unknown as PositionView
}
