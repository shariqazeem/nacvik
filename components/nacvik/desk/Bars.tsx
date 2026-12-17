'use client'

import { usePathname } from 'next/navigation'
import { pct, px, usd } from '@/lib/client/format'
import { useWide } from '@/components/venue/lib'
import { AccountButton } from '@/components/wallet/Wallet'
import { marketIntent } from '../MarketSheet'
import { tone } from '../bits'
import { useHx, type View } from '../state'
import { ExTag, Its, Mark } from './kit'

/**
 * The bars of the desk. A phone: the mark and the page's name on top, four text tabs at the foot. A desktop: the
 * mark, the word, five links, then what your agent may do and what you have. No icons, no pills.
 */

const NAMES: { test: (p: string) => boolean; name: string }[] = [
  { test: p => p.startsWith('/agent/pass'), name: 'Pass it on' },
  { test: p => p.startsWith('/agents'), name: 'Agents' },
  { test: p => p.startsWith('/agent'), name: 'Agent' },
  { test: p => p.startsWith('/learn') || p.startsWith('/playbook') || p.startsWith('/replays'), name: 'Learn' },
  { test: p => p.startsWith('/account'), name: 'Account' },
  { test: p => p.startsWith('/markets'), name: 'Markets' },
  { test: p => p.startsWith('/risks'), name: 'What can go wrong' },
  { test: p => p.startsWith('/privacy'), name: 'Privacy' },
  { test: p => p.startsWith('/how'), name: 'How it learns' },
  { test: p => p.startsWith('/read'), name: 'Read' },
]

/** Pages that are the brand's own front door show the word instead of a page name. */
const wordOn = (p: string, landing: boolean) => (p === '/' && landing) || p.startsWith('/pass/') || p.startsWith('/r/')

export function DeskTop() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const path = usePathname() ?? '/'
  const landing = h.home === 'landing' || h.home === 'wait'
  const name = NAMES.find(n => n.test(path))?.name ?? 'Desk'
  const signedIn = h.example || Boolean(v.preview) || (v.signedIn && !v.guest)
  const word = wordOn(path, landing && path === '/')
  if (!wide)
    return (
      <header className="fixed top-0 inset-x-0 z-40 pt-[env(safe-area-inset-top)]" style={{ background: 'var(--paper)', borderBottom: '1px solid var(--line)' }} data-top>
        <div className="k-top">
          <button type="button" onClick={() => h.go('today')} className="press flex items-center gap-2.5 h-10 shrink-0" aria-label="Nacvik, your desk">
            <Mark size={13} />
            {word && <span className="k-word">nacvik</span>}
          </button>
          {h.onTrade ? <MarketButton /> : !word && <span className="name">{name}</span>}
          <span className="flex-1" />
          {h.example && <ExTag />}
          {!signedIn && !v.loading ? (
            <button type="button" onClick={v.connect} className="k-btn sm" data-connect>
              Connect
            </button>
          ) : signedIn && !(path === '/' && !landing) && !h.example ? (
            <button type="button" onClick={() => h.go('pass')} className="press k-num text-[14px] font-semibold h-10 px-1" aria-label={`You have ${usd(h.balance)}. Your account`} data-balance>
              {usd(h.balance)}
            </button>
          ) : null}
        </div>
        {v.preview && (
          <div className="h-[24px] flex items-center justify-center text-[11.5px]" style={{ background: 'var(--line-2)', color: 'var(--ink-3)' }}>
            Development preview. Not your account.
          </div>
        )}
      </header>
    )
  const links: { k: View; label: string; on: boolean }[] = signedIn
    ? [
        { k: 'today', label: 'Desk', on: path === '/' || h.view === 'pass' },
        { k: 'desk', label: 'Trade', on: h.view === 'desk' || h.view === 'markets' },
        { k: 'agent', label: 'Agent', on: h.view === 'agent' },
        { k: 'replays', label: 'Learn', on: h.view === 'replays' },
        { k: 'agents', label: 'Agents', on: h.view === 'agents' },
      ]
    : [
        { k: 'desk', label: 'Trade', on: h.view === 'desk' || h.view === 'markets' },
        { k: 'replays', label: 'Learn', on: h.view === 'replays' },
        { k: 'agents', label: 'Agents', on: h.view === 'agents' },
      ]
  const r = h.ready
  return (
    <header className="fixed top-0 inset-x-0 z-40" style={{ background: 'var(--paper)', borderBottom: '1px solid var(--line)' }} data-top>
      <div className="h-[56px] px-5 xl:px-6 flex items-center gap-5 xl:gap-8">
        <button type="button" onClick={() => h.go('today')} className="press flex items-center gap-2.5 shrink-0" aria-label="Nacvik, your desk">
          <Mark size={13} />
          <span className="k-word">nacvik</span>
        </button>
        <nav aria-label="Main" className="k-nav">
          {links.map(l => (
            <a
              key={l.k}
              href={hrefOf(l.k)}
              onClick={e => {
                e.preventDefault()
                h.go(l.k)
              }}
              aria-current={l.on ? 'page' : undefined}
              data-tab={l.k}
            >
              {l.label}
            </a>
          ))}
        </nav>
        <span className="flex-1" />
        {v.preview && <span className="k-small whitespace-nowrap">Development preview</span>}
        {signedIn && (
          <button type="button" onClick={() => h.go('agent')} className="k-chip press" aria-label={`Your agent: ${r.mode}`} data-mode-chip>
            <Its /> {r.mode}
          </button>
        )}
        {signedIn && (
          <button type="button" onClick={() => h.go('pass')} className="press k-num text-[14px] font-semibold whitespace-nowrap" aria-label={`You have ${usd(h.balance)}. Your account`} data-balance>
            {usd(h.balance)}
          </button>
        )}
        {h.example && <ExTag />}
        <span className="flex items-center gap-2 shrink-0">
          <Night />
          <AccountButton />
        </span>
      </div>
    </header>
  )
}

const hrefOf = (k: View) => (k === 'today' ? '/' : k === 'desk' ? '/trade' : k === 'agent' ? '/agent' : k === 'replays' ? '/learn' : k === 'agents' ? '/agents' : k === 'pass' ? '/account' : '/markets')

/** On a phone's Trade: the market and its price stand in for the page's name. Tap for every market. */
function MarketButton() {
  const { v } = useHx()
  const sym = v.market?.symbol ?? 'SOL'
  return (
    <button type="button" onClick={() => ((marketIntent.tab = 'all'), v.open('market'))} className="press flex items-baseline gap-2 min-w-0 h-10" aria-label={`Market ${sym}. Change market`} data-market-pill>
      <span className="text-[17px] font-bold">{sym}</span>
      <svg width="9" height="6" viewBox="0 0 10 7" aria-hidden className="shrink-0 self-center">
        <path d="M1.5 1.5 5 5l3.5-3.5" fill="none" stroke="var(--ink-3)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="k-num text-[17px] font-semibold">{v.price != null ? px(v.price) : '…'}</span>
      {v.change != null && (
        <span className="k-num text-[12.5px] font-medium" style={{ color: tone(v.change) }}>
          {pct(v.change, { sign: true })}
        </span>
      )}
    </button>
  )
}

function Night() {
  const h = useHx()
  return (
    <button type="button" onClick={() => h.setNight(!h.night)} aria-label={h.night ? 'Day colours' : 'Night colours'} aria-pressed={h.night} data-night-toggle className="press w-9 h-9 rounded-[6px] flex items-center justify-center shrink-0" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
        <path d="M13.5 9.6A6 6 0 0 1 6.4 2.5a6 6 0 1 0 7.1 7.1Z" fill={h.night ? 'var(--ink)' : 'none'} stroke="var(--ink)" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    </button>
  )
}

/** The phone's four places, text only. */
export function DeskTabs() {
  const h = useHx()
  const path = usePathname() ?? '/'
  const items: { k: View; label: string; on: boolean }[] = [
    { k: 'today', label: 'Desk', on: path === '/' || h.view === 'pass' },
    { k: 'desk', label: 'Trade', on: h.view === 'desk' || h.view === 'markets' },
    { k: 'agent', label: 'Agent', on: h.view === 'agent' || h.view === 'agents' },
    { k: 'replays', label: 'Learn', on: h.view === 'replays' },
  ]
  return (
    <nav aria-label="Main" className="fixed bottom-0 inset-x-0 z-40 pb-[env(safe-area-inset-bottom)]" style={{ background: 'var(--paper)', borderTop: '1px solid var(--line)' }} data-bottom-tabs>
      <div className="k-tabs max-w-[560px] mx-auto">
        {items.map(t => (
          <a
            key={t.k}
            href={hrefOf(t.k)}
            onClick={e => {
              e.preventDefault()
              h.go(t.k)
            }}
            aria-current={t.on ? 'page' : undefined}
            data-tab={t.k}
          >
            {t.label}
          </a>
        ))}
      </div>
    </nav>
  )
}
