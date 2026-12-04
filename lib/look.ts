/**
 * "Look around first" on the first screen, kept for this browser session in a cookie with no expiry, so the
 * server knows it too: the page arrives as the desk, not as the first screen that then slides away.
 */
export const LOOK_COOKIE = 'nv-look'

/** Remembers the choice until the browser closes. */
export function rememberLook() {
  try {
    document.cookie = `${LOOK_COOKIE}=1; path=/; samesite=lax`
  } catch {}
}
