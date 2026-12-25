import type { Found } from './Wallet'

/**
 * The wallets in this browser, known before any wallet code is here: they answer a question any page may ask (the Wallet
 * Standard's two events). So the list is drawn in the frame of the press, and Core.tsx, which connects one, catches up.
 */
type Std = { name: string; icon: string; features: Record<string, unknown> }

/** The ones Solana's wallet code can use (isWalletAdapterCompatibleStandardWallet). */
const fits = (w: Std) => 'standard:connect' in w.features && 'standard:events' in w.features && ('solana:signTransaction' in w.features || 'solana:signAndSendTransaction' in w.features)

let here: Std[] | null = null
const subs = new Set<() => void>()

function ask() {
  if (here) return
  here = []
  const register = (...ws: Std[]) => {
    const fresh = ws.filter(w => w?.features && !here!.includes(w))
    here = [...here!, ...fresh]
    if (fresh.length) subs.forEach(f => f())
    return () => {
      here = here!.filter(w => !fresh.includes(w))
      subs.forEach(f => f())
    }
  }
  try {
    window.addEventListener('wallet-standard:register-wallet', e => (e as CustomEvent<(api: { register: typeof register }) => void>).detail({ register }))
    window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: { register } }))
  } catch {}
}

/** The wallet you signed in with last on this device stands at the front. */
const LAST = 'nv-wallet'
export const setLast = (name: string) => {
  try {
    localStorage.setItem(LAST, name)
  } catch {}
}
export const lastFirst = <T,>(ws: T[], nameOf: (w: T) => string): T[] => {
  let last: string | null = null
  try {
    last = localStorage.getItem(LAST)
  } catch {}
  return [...ws.filter(w => nameOf(w) === last), ...ws.filter(w => nameOf(w) !== last)]
}

export function seen(): Found[] {
  ask()
  const all = here!.filter(fits)
  return lastFirst(
    all.filter((w, i) => all.findIndex(x => x.name === w.name) === i).map(w => ({ name: w.name, icon: w.icon })),
    w => w.name,
  )
}

/** Tells you when one more has answered. */
export function onSeen(f: () => void) {
  subs.add(f)
  return () => void subs.delete(f)
}
