'use client'

import { Failed } from '@/components/screens/legal/Lost'

/**
 * A screen that failed to draw: a way to try again, and one step to the front page.
 * Nothing on a screen holds your money: your trades, their stops and your USDC are where they were.
 */
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <Failed reset={reset} />
}
