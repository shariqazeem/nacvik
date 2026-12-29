/**
 * Whether someone without a wallet may trade with practice money on yesterday's real prices (lib/course/first.ts). This
 * server's STRANGERS_TRY=1. Without it the pages don't offer it and /api/try refuses. Development servers have it on,
 * unless it's 0.
 */
export const strangersTry = () => (process.env.STRANGERS_TRY ? process.env.STRANGERS_TRY === '1' : process.env.NODE_ENV === 'development')

/**
 * Whether someone without a wallet may type how they trade, and see the rules and their last 30 days (lib/agent/tryout.ts).
 * On, unless this server says WORDS_OPEN=0. What it may cost a day is in lib/agent/budget.ts.
 */
export const wordsOpen = () => process.env.WORDS_OPEN !== '0'

/**
 * A copy of the app to look around in with your own account before it goes live: NACVIK_COPY=1 on that server. It reads
 * your account as always, and it never sends the exchange anything but reads (lib/live/pacifica.ts), so nothing on it
 * can place, move, close, approve or withdraw. A deposit is refused before your wallet is asked (lib/client/real.ts).
 */
export const justLooking = () => process.env.NACVIK_COPY === '1'
export const LOOKING = 'This is a copy to look around in. Nothing on it moves your money.'

/**
 * Whether orders may wait at a price (lib/live/atprice.ts). AT_PRICE=0 on this server closes that: no new one is taken, and
 * the engine takes back every one that waits. A version that doesn't know them would leave them on the exchange and show
 * them nowhere, so this comes before going back to one.
 */
export const atPriceOpen = () => process.env.AT_PRICE !== '0'
export const AT_PRICE_CLOSED = 'Orders at a price are paused right now, so nothing was sent.'
