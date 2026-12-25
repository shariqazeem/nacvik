'use client'

import dynamic from 'next/dynamic'
import { useAccount } from '@/components/app/account'
import { Home } from './Home'

const Trade = dynamic(() => import('../trade/Trade').then(m => m.Trade))

/** The front page: Trade, once you have an account; the front door for everyone else. The server knows which from the start. */
export function Front() {
  return useAccount() ? <Trade /> : <Home />
}
