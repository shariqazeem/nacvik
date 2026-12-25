/** Class names, the empty ones left out. */
export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ')

/** A style with CSS variables in it. */
export const vars = (v: Record<`--${string}`, string | number>) => v as React.CSSProperties
