/**
 * Whether someone without a wallet may trade: with practice money on yesterday's real prices, and with a strategy in
 * their own words (lib/course/first.ts, lib/agent/tryout.ts). One switch for the whole of it: this server's
 * STRANGERS_TRY=1. Without it the pages don't offer it and /api/try refuses. Development servers have it on, unless it's 0.
 */
export const strangersTry = () => (process.env.STRANGERS_TRY ? process.env.STRANGERS_TRY === '1' : process.env.NODE_ENV === 'development')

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
