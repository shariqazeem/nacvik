/**
 * Code that comes when it's needed: a wallet's, the money steps', Solana's.
 *
 * Nacvik's files are replaced when it's updated, so a page opened before that can't get them any more, however often you
 * press. Then the page is opened afresh, once, and says why (justUpdated). When it's only the connection, whoever asked
 * says so, and the next press asks again.
 */
const KEY = 'nacvik.updated'
/** It never opens itself afresh twice in this long: something else is wrong then. */
const ONCE_IN = 60_000
/** What the page says after it has: only right after it. */
const SAID_FOR = 15_000

/** The file that didn't come: its address is in what the bundler says. */
const fileOf = (e: unknown) => (e instanceof Error ? e.message : '').match(/[^\s(]*\/_next\/static\/[^\s)]+/)?.[0]

const gone = (file: string) =>
  fetch(file, { method: 'HEAD', cache: 'no-store' }).then(
    r => r.status === 404,
    () => false,
  )

/** True the first time in a while, and remembers it for the page that comes. */
function first(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < ONCE_IN) return false
    sessionStorage.setItem(KEY, String(Date.now()))
    return true
  } catch {
    return false // what can't be remembered could go round and round
  }
}

/** For what you've just pressed. What's only fetched ahead of you is left alone: a page never opens itself afresh for that. */
export async function bring<T>(get: () => Promise<T>): Promise<T> {
  try {
    return await get()
  } catch (e) {
    const file = fileOf(e)
    if (!file || !(await gone(file)) || !first()) throw e
    window.location.reload()
    return new Promise<T>(() => {}) // this page is going: nothing in it has an answer any more
  }
}

/** This page has just opened itself afresh, in the middle of something you pressed. */
export function justUpdated(): boolean {
  try {
    return Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < SAID_FOR
  } catch {
    return false
  }
}
