'use client'

import { usePathname } from 'next/navigation'
import { useHx } from './state'
import { useSignIn } from '@/components/wallet/Wallet'
import { usd } from '@/lib/client/format'
import { Go, Its, Lines, Mark, Money, Roll, Tag, You } from '@/components/ui/kit'
import { useHave } from '../screens/money/have'
import { useAccount } from './account'
import { onTrade, useHeld, usePick } from './held'

export { useAccount }

/** The places of the app: in the bar on a laptop, in the menu on a phone. */
export const PLACES: { href: string; words: string; on: (path: string, account: boolean) => boolean }[] = [
  { href: '/trade', words: 'Trade', on: onTrade },
  { href: '/agent', words: 'Agent', on: p => (p.startsWith('/agent') && !p.startsWith('/agents')) || p.startsWith('/pass') },
  { href: '/learn', words: 'Learn', on: p => /^\/(learn|read|agents|r\/|how)/.test(p) },
]

/**
 * The bar: the mark, what's open right now, the places, and your balance or Connect wallet. On a phone, the mark, what's
 * open, and the menu. Who you are is known on the server, so the first picture is the right one.
 */
export function Bar({ menu, onMenu }: { menu: boolean; onMenu: () => void }) {
  const h = useHx()
  const { v } = h
  const { warm } = useSignIn()
  const path = usePathname() ?? '/'
  const account = useAccount()
  const held = useHeld(path, account)
  const pick = usePick()
  const { all } = useHave()
  const equity = h.example ? null : all
  return (
    <header className="top">
      <Go href="/" className="logo" aria-label="Nacvik, home">
        <Mark />
        <span>nacvik</span>
      </Go>
      {h.example ? (
        <Tag>Example</Tag>
      ) : v.preview ? (
        <span className="what">
          Preview<span className="wide">, not your account</span>
        </span>
      ) : (
        !account && path === '/' && <span className="what">Perps on Solana</span>
      )}
      <div className="live">
        {held.map(x => (
          <Go key={x.key} href={x.href} onClick={x.market ? pick(x.market) : undefined} data-held={x.key}>
            <span className="sr">{x.said}</span>
            {x.who === 'you' ? <You /> : <Its />}
            {x.words && <span className="of-what">{x.words}</span>}
            {x.asks && (
              <>
                <span className="wide" aria-hidden>
                  {x.asks}
                </span>
                <span className="tall" aria-hidden>
                  It asks
                </span>
              </>
            )}
            {x.pnl != null && <Money n={x.pnl} />}
          </Go>
        ))}
      </div>
      <nav aria-label="Main">
        {PLACES.map(p => (
          <Go key={p.href} href={p.href === '/trade' && v.marketId !== 'pac-SOL' ? `/trade?m=${encodeURIComponent(v.marketId)}` : p.href} aria-current={p.on(path, account) ? 'page' : undefined}>
            {p.words}
          </Go>
        ))}
      </nav>
      {account ? (
        <Go href="/account" className="me mine" aria-current={path.startsWith('/account') ? 'page' : undefined}>
          {equity == null ? (
            'Account'
          ) : (
            <>
              <span className="sr">Account, </span>
              <Roll>{usd(equity)}</Roll>
            </>
          )}
        </Go>
      ) : (
        <button type="button" className="me" onClick={v.connect} onPointerEnter={warm} onFocus={warm} data-connect>
          Connect wallet
        </button>
      )}
      <button type="button" className="burger" aria-label={menu ? 'Close the menu' : 'Menu'} aria-expanded={menu} aria-controls="menu" onClick={onMenu} data-burger>
        <Lines />
      </button>
    </header>
  )
}
