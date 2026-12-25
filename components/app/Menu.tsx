'use client'

import { usePathname } from 'next/navigation'
import { useHx } from './state'
import { useSignIn } from '@/components/wallet/Wallet'
import { usd } from '@/lib/client/format'
import { Btn, cx, Go } from '@/components/ui/kit'
import { PLACES, useAccount } from './Bar'

const STATE = { learning: 'Learning', ready: 'Ready', trading: 'Trading' } as const

/** What isn't in the bar. On a laptop these are at the foot of Learn and Account. */
const also = (symbol: string): [href: string, words: string][] => [
  ['/read', 'Read any trader'],
  ['/agents', 'Agents in public'],
  ['/learn/moves', `How ${symbol} moves`],
  ['/how', 'How it works'],
  ['/risks', 'Risks'],
  ['/privacy', 'Privacy'],
]

/** The phone's menu: the four places, large, then the rest. It closes when you arrive. */
export function Menu({ gone, onShut }: { gone: boolean; onShut: () => void }) {
  const h = useHx()
  const { v } = h
  const { warm } = useSignIn()
  const path = usePathname() ?? '/'
  const account = useAccount()
  // The page you're on: nothing will arrive, so it closes now.
  const shut = (href: string) => () => void (href === path && onShut())
  const equity = h.example ? null : v.real.account?.equity
  return (
    <div id="menu" className={cx('menu', gone && 'gone')} data-menu-open={gone ? undefined : ''}>
      <nav className="big" aria-label="Places">
        {PLACES.map(p => (
          <Go key={p.href} href={p.href} onClick={shut(p.href)} aria-current={p.on(path, account) ? 'page' : undefined}>
            {p.words}{' '}
            {p.href === '/agent' && (h.example || (account && !v.loading)) && <span className="grey">{STATE[h.ready.state]}</span>}
          </Go>
        ))}
        {account && (
          <Go href="/account" onClick={shut('/account')} aria-current={path.startsWith('/account') ? 'page' : undefined}>
            Account{' '}
            {equity != null && <span className="grey num">{usd(equity)}</span>}
          </Go>
        )}
      </nav>
      <nav className="also" aria-label="More">
        {also(v.marketId.startsWith('pac-') ? v.marketId.slice(4) : 'SOL').map(([href, words]) => (
          <Go key={href} href={href} onClick={shut(href)}>
            {words}
          </Go>
        ))}
      </nav>
      {!account && (
        <Btn onPress={() => (onShut(), v.connect())} onPointerDown={warm}>
          Connect wallet
        </Btn>
      )}
    </div>
  )
}
