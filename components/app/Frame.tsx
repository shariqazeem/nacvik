'use client'

import '@/app/nacvik.css'
import dynamic from 'next/dynamic'
import { usePathname } from 'next/navigation'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { HxProvider, useHx } from './state'
import { cx, tell } from '@/components/ui/kit'
import { justUpdated } from '@/lib/client/late'
import { ADDRESS } from '@/lib/client/leave'
import { useMatched } from '@/lib/client/matched'
import { useAccount } from './account'
import { useBack } from './back'
import { Bar } from './Bar'
import { Column, useColumnState, useStand } from './column'
import { Connect } from './Connect'
import { Leaving } from './Leaving'
import { Menu } from './Menu'
import { Notes } from './Notes'
import { usePassing } from './passing'

/** The page's paper: --paper in app/nacvik.css, by day and at night. */
const DAY = '#FFFFFF'
const NIGHT = '#0B0B0C'

const Kept = dynamic(() => import('./Kept'), { ssr: false })
const Along = dynamic(() => import('./Along'), { ssr: false })
const Here = dynamic(() => import('./Here'), { ssr: false })
/** Someone showed it how they trade in this browser, before they had an account (lib/client/start.ts). */
const began = () => {
  try {
    return localStorage.getItem('nacvik.start.v1') != null
  } catch {
    return false
  }
}
/** Something was drawn in this browser, and it isn't with an account yet (lib/client/marks.ts). */
const drew = () => {
  try {
    return (localStorage.getItem('nacvik:marks') ?? '[]') !== '[]'
  } catch {
    return false
  }
}

/** This browser gets notifications (lib/client/push.ts), so something may be waited for here without a wallet. */
const hears = () => {
  try {
    return localStorage.getItem(ADDRESS) != null
  } catch {
    return false
  }
}

/**
 * The page, in a component of its own. While one of its scripts is still on its way (the one for app/error.tsx, on a slow
 * connection) React waits where the page is put in; were that <main> itself, it would lose its place in what the server
 * drew, throw all of it away and draw it again.
 */
const Inside = ({ children }: { children: ReactNode }) => children

/**
 * The frame every new page stands in: the bar, the phone's menu, the messages, and under everything the stage, which is
 * mounted once and never leaves, so the chart and the ring go with you from page to page. When there's one thing to do, it
 * stands in the column in place of the page's own words (column.tsx).
 */
export function Frame({ children, stage }: { children: ReactNode; stage?: ReactNode }) {
  return (
    <HxProvider>
      <Framed stage={stage}>{children}</Framed>
    </HxProvider>
  )
}

/** The same, inside an HxProvider that's already there. */
export function Framed({ children, stage }: { children: ReactNode; stage?: ReactNode }) {
  const { night } = useHx()
  const root = useRef<HTMLDivElement>(null)
  const path = usePathname() ?? '/'
  usePassing(root)
  // The browser's own bar is of the same paper as the page, by day and at night. (A new page brings its white one along.)
  useEffect(() => document.querySelector('meta[name=theme-color]')?.setAttribute('content', night ? NIGHT : DAY), [night, path])

  // It opened itself afresh in the middle of something you pressed.
  useEffect(() => {
    if (justUpdated()) tell('Nacvik has just been updated. Try that again.')
  }, [])

  // The first page of a visit is simply there; from then on, a new page's words rise into place.
  const [fresh, setFresh] = useState(true)
  useEffect(() => {
    const t = setTimeout(() => setFresh(false), 1200)
    return () => clearTimeout(t)
  }, [])
  const turned = useCallback(() => setFresh(false), [])

  const account = useAccount()
  const matched = useMatched()
  const { column, Steps, signed } = useColumnState(path)
  const { at } = column
  const step = at === 'connect' ? <Connect signed={signed} /> : at && Steps ? <Steps at={at} /> : null

  // The menu, and the moment it takes to leave.
  const [menu, setMenu] = useState(false)
  const [shown, setShown] = useState(false)
  useEffect(() => setMenu(false), [path, at])
  useEffect(() => {
    if (menu) return setShown(true)
    const t = setTimeout(() => setShown(false), 170)
    return () => clearTimeout(t)
  }, [menu])
  const shut = useCallback(() => setMenu(false), [])
  useEffect(() => {
    if (!menu) return
    // A window made as wide as a laptop's has the places in its bar.
    const wide = window.matchMedia('(min-width: 760px)')
    wide.addEventListener('change', shut)
    return () => wide.removeEventListener('change', shut)
  }, [menu, shut])

  // Escape, and a phone's Back, put away what's open.
  const { shut: leave } = column
  const away = useCallback(() => (setMenu(false), leave()), [leave])
  const over = menu || at != null
  useBack(over, away)
  useStand(at)
  useEffect(() => {
    if (!over) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      away()
      if (menu) root.current?.querySelector<HTMLElement>('.burger')?.focus()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [over, menu, away])

  // A phone's keyboard covers the page instead of making it shorter: the button moves up by as much (--kb).
  useEffect(() => {
    const view = window.visualViewport
    if (!view) return
    const fit = () => {
      const up = Math.round(window.innerHeight - view.height * view.scale)
      root.current?.toggleAttribute('data-kb', up > 120)
      root.current?.style.setProperty('--kb', `${up > 120 ? Math.max(0, Math.round(up - view.offsetTop)) : 0}px`)
    }
    view.addEventListener('resize', fit)
    view.addEventListener('scroll', fit)
    return () => {
      view.removeEventListener('resize', fit)
      view.removeEventListener('scroll', fit)
    }
  }, [])

  return (
    <Column.Provider value={column}>
      <div className="nv" ref={root} data-fresh={fresh ? '' : undefined} data-menu={menu ? '' : undefined}>
        <a className="skip" href="#page">
          Skip to the page
        </a>
        <div className="stage" inert={menu}>
          {stage}
        </div>
        <Bar menu={menu} onMenu={() => setMenu(m => !m)} />
        {(menu || shown) && <Menu gone={!menu} onShut={shut} />}
        <main id="page" className={cx('screen', step && 'stepping')} tabIndex={-1} inert={menu}>
          <Inside>{children}</Inside>
          {step}
        </main>
        <Notes />
      </div>
      <Leaving path={path} root={root} onTurn={turned} />
      {account && matched && began() && <Kept />}
      {account && matched && drew() && <Along />}
      {matched && (account || hears()) && <Here />}
    </Column.Provider>
  )
}
