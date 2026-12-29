import { Money } from '@/components/ui/kit'
import type { PastRun } from '@/lib/agent/backtest'
import { andList, px } from '@/lib/client/format'
import { Strand } from '../past/Strand'
import { count, dayOf, sideWords } from '../past/words'

/** A price without its sign: two of them stand under each trade. */
const bare = (p: number) => px(p).replace('$', '')

/** Every trade some rules would have made on the last 30 days, each as its strand, and how they were tried. `at`: when, Unix seconds. */
export function Tested({ run, at = null }: { run: Pick<PastRun, 'trades' | 'markets' | 'list'>; at?: number | null }) {
  const list = run.list.filter(t => t.pnl != null && t.exitAt != null)
  const mins = at == null ? null : Math.max(1, Math.round((Date.now() / 1000 - at) / 60))
  const ago = mins == null ? null : mins < 90 ? count(mins, 'minute') : count(Math.round(mins / 60), 'hour')
  return (
    <section className="tested" aria-label="Its trades on past prices">
      <h2>
        {list.length < run.trades ? `The newest ${list.length}` : count(list.length, 'trade')}
        <span>
          on past prices of {andList(run.markets)}
          {ago && `, tested ${ago} ago`}
        </span>
      </h2>
      <ul className="strands">
        {list.map(t => (
          <li key={`${t.symbol} ${t.at}`}>
            <div>
              <time>{dayOf(t.exitAt!)}</time>
              <Strand path={t.path ?? [0, Math.sign(t.pnl!)]} by="practice" />
              <b>
                <Money n={t.pnl!} />
              </b>
              <span>{sideWords(t.symbol, t.side)}</span>
              <small className="num">
                {bare(t.entry)} to {bare(t.exit!)}
              </small>
            </div>
          </li>
        ))}
      </ul>
      <p className="sub">It looks every 15 minutes, as it does live. When a candle reaches both, its stop comes first. Fees are in, funding isn’t. On live prices Claude looks at each trade first, and can say no. Past prices aren’t a promise.</p>
    </section>
  )
}
