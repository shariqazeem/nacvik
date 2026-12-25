/** The wallets we name: where to get one, and on a phone, how to open Nacvik inside its own browser. */
const inside = (at: string) => () => {
  const u = new URL(window.location.href)
  u.searchParams.delete('carry')
  return `${at}/${encodeURIComponent(u.toString())}?ref=${encodeURIComponent(window.location.origin)}`
}
export const WALLETS: { name: string; get: string; link: () => string }[] = [
  { name: 'Phantom', get: 'https://phantom.com/download', link: inside('https://phantom.app/ul/browse') },
  { name: 'Solflare', get: 'https://solflare.com/download', link: inside('https://solflare.com/ul/v1/browse') },
  { name: 'Backpack', get: 'https://backpack.app/download', link: inside('https://backpack.app/ul/v1/browse') },
]
export const GET = WALLETS.map(w => ({ name: w.name, url: w.get }))

const agent = () => (typeof navigator === 'undefined' ? '' : navigator.userAgent)
export const isPhone = () => /iPhone|iPad|iPod|Android/i.test(agent()) || (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/**
 * On Android, Solana's wallet code can also ask a wallet app from here (Mobile Wallet Adapter). It lists that by this
 * name once it's loaded, in the same browsers as this says yes to.
 */
export const APP = 'Mobile Wallet Adapter'
export const canAskApp = () => /android/i.test(agent()) && !/(WebView|Version\/.+Chrome\/|; wv\))/i.test(agent())
