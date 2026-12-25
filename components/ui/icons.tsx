/** The few shapes there are. All of them take the colour of the words they stand in. */

/** Your dot and your agent's ring: the mark. */
export const Mark = () => (
  <svg viewBox="8 8 84 36" aria-hidden>
    <circle cx="24" cy="26" r="15" fill="var(--ink)" />
    <circle cx="68" cy="26" r="13" fill="none" stroke="var(--agent)" strokeWidth="8" />
  </svg>
)
const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const
export const Next = () => (
  <svg viewBox="0 0 9 14" {...line}>
    <path d="m1.5 1.5 5.5 5.5-5.5 5.5" />
  </svg>
)
export const Back = () => (
  <svg viewBox="0 0 9 14" {...line}>
    <path d="M7.5 1.5 2 7l5.5 5.5" />
  </svg>
)
export const Down = () => (
  <svg viewBox="0 0 14 9" {...line} strokeWidth={2.4}>
    <path d="m1.5 1.5 5.5 5.5 5.5-5.5" />
  </svg>
)
export const Cross = () => (
  <svg viewBox="0 0 14 14" {...line}>
    <path d="M2 2l10 10M12 2 2 12" />
  </svg>
)
export const Check = () => (
  <svg viewBox="0 0 12 10" {...line} strokeWidth={2.2}>
    <path d="m1.4 5.4 2.9 2.9 6.2-6.7" />
  </svg>
)
/** Two lines that cross when the menu is open (nacvik.css, .burger). */
export const Lines = () => (
  <svg viewBox="0 0 22 10" {...line}>
    <path d="M1 1.5h20" />
    <path d="M1 8.5h20" />
  </svg>
)
