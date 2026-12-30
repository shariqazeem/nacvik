import { How } from '@/components/screens/how/How'
import { BUILDER, feeWords } from '@/lib/live/builder'
import { shared } from '@/lib/share'

export const metadata = shared({
  title: 'How it works',
  description: 'You chart and trade perps on Solana. Your agent learns from your trades or takes your setup, practises until it beats luck, and trades for you once you unlock it.',
  path: '/how',
})

/** The whole of it in five steps, on the app's own chart, dot and ring (components/screens/how/How.tsx). */
export default function Page() {
  return <How fee={BUILDER && feeWords(BUILDER.fee)} />
}
