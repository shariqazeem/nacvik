/**
 * How large the words at one place on the stage are. A step that opens over a page can stand its own words at the same
 * place for a moment: the newest there counts, and one that goes takes only its own size along, never that of who stays.
 */
export type Size = { w: number; h: number }
const NONE: Size = { w: 0, h: 0 }

export function sizeHere() {
  const there = new Map<object, Size>()
  let now = NONE
  return {
    /** The size of whoever stands there now; nothing while nobody does. */
    get now() {
      return now
    },
    /** `who` is this large, or has gone (null). */
    is(who: object, size: Size | null) {
      if (size) there.set(who, size)
      else there.delete(who)
      now = NONE
      for (const s of there.values()) now = s
    },
  }
}
