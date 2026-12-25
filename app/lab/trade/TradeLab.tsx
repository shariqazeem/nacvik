'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Trade, type Desk } from '@/components/screens/trade/Trade'
import { useHx } from '@/components/app/state'
import { stage } from '@/components/stage'
import { useVenue } from '@/components/venue/store'
import { handsOf } from '../chart/hands'

/**
 * /lab/trade?preview=open|funded|small|key|proposal|tomorrow&m=pac-SOL&key=1&add=475&fail=…&still=1
 *
 * `own`: Trade as it is, for whoever is signed in: its calls go to /api/real like anyone's. For a
 * made-up account that answers them itself.
 *
 * `key`: Nacvik may already place its orders. `add`: this much more USDC in it. Both take a second or two to be there.
 * `fail`: what goes wrong, in the server's own words. not: the price check refuses it. unsure: nobody answers, and it
 * turns out to be open. never: nobody answers, and it never went. close, part, move: the same for closing and for a line.
 * nokey: it can't close it, because it may not place your orders any more.
 * long, slow: an order takes nine seconds, a line four.
 * yes, yesnever: your yes to its question is refused, or nobody answers.
 * `still`: as for someone who asked their device for less movement: everything is where it ends, and the ring doesn't turn.
 */
const SAYS: Record<string, string> = {
  not: 'Nacvik’s price and CoinGecko’s disagree by 1.4% right now, so this isn’t placed. Try again in a minute.',
  key: 'Approve trading first: one signature in your wallet.',
  unsure: 'The exchange didn’t answer in time, so the order may or may not have gone through. Check your positions before trying again.',
  close: 'It didn’t close: the exchange was busy. Try again.',
  nokey: 'Approve trading again to close it here. Its stop is still in place.',
  part: 'Only part of your SOL long closed. Look again in a moment, then close the rest.',
  move: 'Your stop didn’t move: the exchange was busy. Try again.',
  yes: 'The price moved since your agent asked, so this trade could now lose more than it said. Skip this one; it asks again if the setup comes back.',
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

// Before anything of the stage asks for it.
if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('still')) {
  const ask = window.matchMedia.bind(window)
  window.matchMedia = q => (q.includes('prefers-reduced-motion') ? Object.assign(new EventTarget(), { matches: true, media: q, onchange: null, addListener() {}, removeListener() {} }) as unknown as MediaQueryList : ask(q))
}

export function TradeLab({ q }: { q: Record<string, string | undefined> }) {
  const { money, approved } = useVenue()
  const { respond } = useHx()
  useEffect(() => void handsOf(stage.chart), [])
  const fail = q.fail
  // Nothing reads an example account again, so the lab says it was read just now, and asked for at that moment too.
  const [readAt, setReadAt] = useState(0)
  useEffect(() => {
    const on = () => setReadAt(Date.now())
    on()
    const id = setInterval(on, 2_000)
    return () => clearInterval(id)
  }, [])

  const made = useRef(false)
  useEffect(() => {
    if (made.current || !money.example) return
    made.current = true
    if (q.key && !approved) void money.approve()
    if (Number(q.add) > 0) void money.deposit(Number(q.add), () => {})
  }, [money, approved, q.key, q.add])

  const desk = useMemo<Partial<Desk>>(() => {
    const no = (key: string, ms: number) => wait(ms).then(() => Promise.reject(new Error(SAYS[key])))
    return {
      place: fail === 'not' || fail === 'key' ? () => no(fail, 1100) : fail === 'long' ? async o => (await wait(9000), money.place(o)) : fail === 'never' ? () => no('unsure', 2500) : fail === 'unsure' ? async o => (void wait(5000).then(() => money.place(o)), no('unsure', 2500)) : money.place,
      close: fail === 'close' || fail === 'part' || fail === 'nokey' ? () => no(fail, 1200) : money.close,
      move: fail === 'move' ? () => no('move', 1500) : fail === 'slow' ? async o => (await wait(4000), money.move(o)) : money.move,
      respond: (p, a) => (a === 'place' && fail === 'yes' ? no('yes', 1200) : a === 'place' && fail === 'yesnever' ? no('unsure', 2500) : respond(p, a)),
      pick: id => window.location.assign(`/lab/trade?${q.own ? 'own=1&' : ''}m=${encodeURIComponent(id)}`),
      readAt,
      askedAt: readAt,
      placing: [],
    }
  }, [fail, money, respond, readAt, q.own])
  return <Trade desk={q.own ? { pick: desk.pick } : desk} />
}
