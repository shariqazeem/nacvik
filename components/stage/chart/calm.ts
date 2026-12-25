let asked: MediaQueryList | null | undefined

/** You asked your device for less movement: everything is where it's going at once. */
export const isCalm = () => {
  if (asked === undefined) asked = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
  return !!asked?.matches
}
