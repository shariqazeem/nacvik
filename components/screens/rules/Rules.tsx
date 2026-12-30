'use client'

import { useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useHx } from '@/components/app/state'
import { useRing, useStage } from '@/components/stage'
import { Btn, cash, cx, Do, Go, Main, Money, Page, Row, Rows, Switch, TextLink, tone, useTo, X } from '@/components/ui/kit'
import type { Change } from '@/lib/agent/adapt'
import { countAfter, sameEdit } from '@/lib/agent/edit'
import { heldWords, times } from '@/lib/agent/held'
import { MIN_TRADES, PROVE_TRADES } from '@/lib/agent/readiness'
import type { Count } from '@/lib/agent/since'
import { zoneWidthWords } from '@/lib/agent/style'
import { useAnswerChange, useKeepEdit, useSetRule, useStayEdit } from '@/lib/client/agent'
import { andList, usd } from '@/lib/client/format'
import { useMarksHeld } from '@/lib/client/marks'
import { Strand } from '../past/Strand'
import { useTrades, type Trade } from '../past/trades'
import { address, count, dayOf, moneyOf, sideWords, within } from '../past/words'
import { Month } from './Line'
import { followed, inOrder, isField, laidOver, nameOf, safer, sameIn, sayOf, valuesOf, type Extra, type Field, type Said } from './rules'
import { scaleOf, type Run } from './run'
import { Tested } from './Tested'
import { useRules, useRuns, type RulesView } from './useRules'
import { Values } from './Values'
import { Whose } from './Whose'
import '../past/past.css'
import './rules.css'

/**
 * What it trades by, as sentences you can read in one go. A tap on one opens it in place: its other values, each with
 * what it would have made on the last 30 days, and the trades of yours it came from. Pick a value and the sentence, the
 * line of its 30 days and the number say what that would be, before anything is changed.
 *
 * Which one is open is in the address, so it can be linked to and gone back to.
 */

/** A change you're looking at, and what was tried along with it, so its result stays here when its rule closes. */
type Pick = { change: Change; asked: Change[] }

const AT = '/agent/rules'
const uniq = (cs: Change[]) => cs.filter((c, i) => cs.findIndex(x => sameEdit(x, c)) === i)
/** The values of a rule, and all that has to be tried to show them beside what it trades now. */
function askedFor(field: Field, at: Change, r: RulesView) {
  const values = valuesOf(field, at, [r.now!, r.learned!], r.s.own)
  return { values, asked: uniq([...values.map(v => v.change), r.now!]).slice(0, 8) }
}

export function Rules() {
  const h = useHx()
  const { ring } = useRing()
  const r = useRules()
  const t = useTrades()
  const to = useTo()
  const q = useSearchParams()
  const open = q.get('rule')
  const see = q.get('see') === 'past'
  /** One with a single value has nothing to change: your own conditions for one side only go in on that one. */
  const turns = (k: string): k is Field => isField(k) && r.now != null && valuesOf(k, r.now, [], r.s.own).length > 1
  const field = open && turns(open) ? open : null
  useStage({ place: 'corner', ring })

  const [pick, setPick] = useState<Pick | null>(null)
  /** What you just kept, and its result: it stands here until the account says something else than before (`from`). */
  const [kept, setKept] = useState<{ from: Change; change: Change; run: Run | null; words: string } | null>(null)
  const at = pick?.change ?? (r.now && kept && sameEdit(kept.from, r.now) ? kept.change : r.now)

  // ---- what the change would have done ----
  const opened = useMemo(() => (field && at && r.now ? askedFor(field, at, r) : null), [field, at, r])
  const asked = useMemo(() => opened?.asked ?? pick?.asked ?? [], [opened, pick])
  const tries = useRuns(r.ex, asked)
  const base = (r.now && tries.of(r.now)) || r.run
  const run = pick ? tries.of(pick.change) : kept && at === kept.change ? kept.run : base
  const shown = run ?? base
  const scale = useMemo(() => scaleOf([shown, base].filter((x): x is Run => x != null)), [shown, base])

  // ---- one open at a time, in the address ----
  const show = useCallback(
    (o: { rule?: string | null; see?: boolean }, push = false) => window.history[push ? 'pushState' : 'replaceState'](null, '', to(address(AT, { rule: o.rule, see: o.see ? 'past' : null }))),
    [to],
  )
  const openRule = (key: string | null) => {
    // The example has a result for one change at a time: another rule starts from what it trades now.
    if (key && r.example) setPick(null)
    show({ rule: key, see })
  }
  const undo = useCallback(() => setPick(null), [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.nv[data-menu]')) return
      if (pick) undo()
      else if (open) show({ see })
      else if (see) show({})
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [pick, open, see, show, undo])

  // ---- keeping it ----
  const keepEdit = useKeepEdit()
  const answer = useAnswerChange()
  const trading = r.its === 'Trading'
  /** Its practice speaks for the rules it was made on, so other ones start its count again. While it trades, what your money goes by is said instead. */
  const counts = !r.example && !trading && (h.readiness?.practice.n ?? 0) > 0
  const counted = (count: Count) => (count === 'back' ? 'Its practice goes on from where it was.' : count === 'again' && counts ? 'Its practice counts from here.' : null)
  /** What going by other rules costs, before you press: on the button, and in a sentence. */
  const cost = (to: Change): [button: string, then: string] | null =>
    !r.now || r.example
      ? null
      : trading
        ? safer(r.now, to)
          ? null
          : [`${PROVE_TRADES} practice trades before it uses your money`, `it takes ${PROVE_TRADES} practice trades before it uses your money`]
        : counts && countAfter(r.counts, r.now, to) === 'again'
          ? r.its === 'Ready'
            ? ['It has to get ready again on this', 'it has to get ready again']
            : ['Its practice counts from 0 again', 'its practice counts from 0 again']
          : null
  /** The same for going back to what it learned. */
  const goingBack = r.taken && r.learned ? cost(r.learned) : null
  const backCost = goingBack && `If you put it back, ${goingBack[1]}.`
  const keep = async () => {
    if (!pick || !r.now || !r.learned) return
    const { change } = pick
    const from = r.now
    const did = r.example ? null : r.found && sameEdit(change, r.found.change) ? await answer.mutateAsync({ answer: 'take' }) : r.taken && sameEdit(change, r.learned) ? await answer.mutateAsync({ answer: 'back' }) : await keepEdit.mutateAsync(change)
    const words = !did ? 'In your own agent, it would practise by this now.' : trading && !safer(from, change) ? `Kept. ${PROVE_TRADES} practice trades before it uses your money.` : `Kept. ${counted(did.count) ?? 'It practises by this now.'}`
    setKept({ from, change, run: run ?? null, words })
    if (!r.example) setPick(null)
  }
  const done = kept && (!pick || sameEdit(kept.change, pick.change)) ? kept.words : null
  const back = async () => {
    const from = r.now
    const words = counted((await answer.mutateAsync({ answer: 'back' })).count)
    setKept(words && from && r.learned ? { from, change: r.learned, run: null, words: `Put back. ${words}` } : null)
    setPick(null)
  }

  const s = at ? laidOver(r.s, at) : r.s
  const here = r.state === 'here'
  const none = r.whose === 'basics'
  const changed = (key: Field) => at && r.now && !sameIn(key, at, r.now)

  const rule = (x: RulesView['settings'][number]) => {
    const f = turns(x.key) ? x.key : null
    const flip = r.flips[x.key]
    const now = f && at && r.now && changed(f) ? `${f === 'target' && followed(r.now, at) ? 'Still' : 'Not'} ${nameOf(f, r.now)}` : null
    const why = x.since?.why ?? x.why
    const more = x.since?.more ?? x.more
    const trades = x.since ? [] : x.trades
    const inside = f || flip || why || more || trades.length
    return (
      <Row key={x.key} data-rule={x.key} className={cx(none && !r.shown && 'not-yours', x.filled && 'filled', now && 'new')} words={<Words said={sayOf(x.key, s)} turns={Boolean(f)} />} right={now ?? why ?? undefined} open={open === x.key} onOpen={on => openRule(on ? x.key : null)}>
        {inside ? (
          <Inside id={x.key} open={open === x.key}>
            {f && at && <Choices field={f} at={at} r={r} name={sayOf(x.key, s).join('')} onPick={p => (setKept(null), setPick(p))} />}
            <Why why={why} more={more} />
            {x.since?.tradeId != null && <TextLink href={`/agent/trades/y${x.since.tradeId}`}>Play that trade</TextLink>}
            {x.since && r.taken && f && !sameIn(f, r.taken.change, r.learned!) && <PutBack r={r} cost={backCost} onBack={back} />}
            <From ids={trades} yours={t.you} example={r.example} />
            {flip && <Flip which={x.key} rule={flip} />}
          </Inside>
        ) : undefined}
      </Row>
    )
  }

  return (
    <Page flow className="rules" data-whose={r.whose}>
      <Whose r={r} />

      <div className="one-screen">
        <section className="said-so" aria-label={none ? 'What it practises' : 'Its rules'} aria-busy={!here || undefined}>
          {!here ? (
            <>
              {r.state === 'failed' && <p className="lead">Its rules didn’t load. Trying again.</p>}
              <ul className="blank-rows" aria-hidden>
                {Array.from({ length: 7 }, (_, i) => (
                  <li key={i} />
                ))}
              </ul>
            </>
          ) : (
            <>
              {none && (
                <p className="lead">
                  {!r.needed ? 'It’s writing its rules from your trades.' : `After ${count(r.needed, r.needed === MIN_TRADES ? 'trade' : 'more trade')} of yours, it writes its rules from them.`} Until then it practises these.
                </p>
              )}
              <Notice r={r} pick={pick} onPick={change => (setKept(null), setPick(change && { change, asked: uniq([r.now!, change]) }))} backCost={backCost} onBack={back} />
              <Rows className="told">
                {inOrder(r.settings, r.extras, rule, x => (
                  <Its key={x.key} x={x} open={open === x.key} onOpen={on => openRule(on ? x.key : null)}>
                    <From ids={x.trades} yours={t.you} example={r.example} />
                  </Its>
                ))}
                {!r.example && !none && <Marks open={open === 'marks'} onOpen={on => openRule(on ? 'marks' : null)} />}
              </Rows>
              {r.own.length > 0 && (
                <>
                  <h2>Your own rules</h2>
                  <Rows className="told own">
                    {r.own.map(o => (
                      <Yours key={o.key} rule={o} open={open === `own-${o.key}`} onOpen={on => openRule(on ? `own-${o.key}` : null)} />
                    ))}
                  </Rows>
                </>
              )}
            </>
          )}
        </section>

        {here && shown && shown.trades > 0 && (
          <section className="its-days" aria-label="What they did on the last 30 days">
            <Month key={`${shown.trades} ${shown.pnl}`} run={shown} was={shown !== base ? base : null} scale={scale} />
            <Days r={r} />
          </section>
        )}
      </div>
      {here && see && r.past && <Tested run={r.past} at={r.testedAt} />}

      <Do>
        <div className={cx('order', pick && !run && 'waits')} aria-live="polite">
          {here && <Result r={r} run={shown} base={base} picked={pick != null} onSee={() => show({ rule: open, see: !see }, !see)} />}
        </div>
        {done ? <p className="aside left">{done}</p> : !pick && here && h.v.real.waiting && !r.example ? <Waiting w={h.v.real.waiting} /> : null}
        <Main>
          {pick && !(done && r.example) ? (
            <>
              <Btn once doing="Keeping it" disabled={!run} under={(pick && cost(pick.change)?.[0]) ?? undefined} onPress={keep}>
                Practise this
              </Btn>
              <X label="Put it back" onPress={undo} />
            </>
          ) : pick ? (
            <>
              <Btn href="/agent" out>Train your own</Btn>
              <X label="Put it back" onPress={() => (undo(), setKept(null))} />
            </>
          ) : (
            <Btn href={h.demo || r.whose === 'words' ? '/agent/words' : `/agent?setup=${r.whose === 'basics' ? '' : r.whose}`}>
              {r.whose === 'words' ? (r.taught?.setup ? 'Change it' : 'Change your words') : h.demo ? 'Tell it how you trade' : r.whose === 'basics' || r.example ? 'Pick a setup' : 'Pick another setup'}
            </Btn>
          )}
        </Main>
      </Do>
    </Page>
  )
}

/** A sentence, with its value marked where it has others. */
const Words = ({ said: [before, value, after], turns }: { said: Said; turns: boolean }) => (
  <>
    {before}
    {turns ? <u>{value}</u> : value}
    {after}
  </>
)

/** What's inside an open one. On a small screen it may open below the edge: then the page goes there. */
function Inside({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null)
  const was = useRef(open)
  useEffect(() => {
    const now = open && !was.current
    was.current = open
    if (!now) return
    const wait = setTimeout(() => el.current?.closest('.row')?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }), 380)
    return () => clearTimeout(wait)
  }, [open])
  return (
    <div className="inside" ref={el} data-inside={id}>
      {children}
    </div>
  )
}

function Choices({ field, at, r, name, onPick }: { field: Field; at: Change; r: RulesView; name: string; onPick: (p: Pick | null) => void }) {
  const { values, asked } = useMemo(() => askedFor(field, at, r), [field, at, r])
  const tries = useRuns(r.ex, asked)
  const is = (c: Change) => values.findIndex(v => sameIn(field, v.change, c))
  return (
    <>
      <p className="on-past">On the last {r.run?.days ?? 30} days of prices, after fees</p>
      <Values name={name} values={values} runs={values.map(v => tries.of(v.change))} now={is(r.now!)} at={is(at)} onPick={k => onPick(sameEdit(values[k].change, r.now!) ? null : { change: values[k].change, asked })} />
      {tries.why && <p className="wrongly">{tries.why}</p>}
    </>
  )
}

/** The reason beside the sentence is all of it on a laptop, unless there's more to say; a phone reads it here. */
const Why = ({ why, more }: { why: string | null; more: string | null }) => (
  <>
    {why && !more && <p className="why tall">{why}</p>}
    {more && <p className="why">{more}</p>}
  </>
)

/** The trades of yours a rule came from, side by side. */
function From({ ids, yours, example }: { ids: number[]; yours: Trade[]; example: boolean }) {
  const list = useMemo(() => yours.filter(x => x.view && ids.includes(x.view.id)), [ids, yours])
  if (!list.length) return null
  return (
    <>
      <p className="on-past">{count(list.length, 'trade')} of yours it came from</p>
      <ul className="strands strip">
        {list.map(x => (
          <li key={x.id} data-strand={x.id}>
            <Go href={`/agent/trades/${x.id}`} aria-label={`${sideWords(x.symbol, x.side)}, ${dayOf(x.closedAt!)}, ${usd(x.pnl, { sign: true })}, ${within(moneyOf('you', example))}`}>
              <Strand path={x.path} by="you" />
              <b>
                <Money n={x.pnl} />
              </b>
              <span>{sideWords(x.symbol, x.side)}</span>
            </Go>
          </li>
        ))}
      </ul>
    </>
  )
}

/** One of its own rules with no setting: whoever wrote it, in their words. */
function Its({ x, open, onOpen, children }: { x: Extra; open: boolean; onOpen: (on: boolean) => void; children: ReactNode }) {
  return (
    <Row data-rule={x.key} words={x.text} right={x.why ?? undefined} open={open} onOpen={onOpen}>
      {x.why || x.trades.length ? (
        <Inside id={x.key} open={open}>
          <Why why={x.why} more={null} />
          {children}
        </Inside>
      ) : undefined}
    </Row>
  )
}

/** One of its own that can be switched off: how much leverage, and how long it waits. */
function Flip({ which, rule }: { which: string; rule: RulesView['own'][number] }) {
  const set = useSetRule()
  const lev = which === 'leverage'
  return (
    <Switch on={rule.active} onFlip={active => set.mutateAsync({ key: rule.key, active })} note={rule.active ? `Without it, ${lev ? 'it can use 5×' : 'it waits 15 minutes'}.` : `It ${lev ? 'uses 5×' : 'waits 15 minutes'} at ${lev ? 'most' : 'least'} without it.`}>
      {rule.text}
    </Switch>
  )
}

/** One you made: from a trade of yours, or an answer you gave it. How often you've kept it since, and whether it goes by it. */
function Yours({ rule, open, onOpen }: { rule: RulesView['own'][number]; open: boolean; onOpen: (on: boolean) => void }) {
  const set = useSetRule()
  return (
    <Row data-rule={`own-${rule.key}`} className={cx(!rule.active && 'off')} words={rule.text} right={!rule.active ? 'Off' : rule.kept ? `You kept it ${rule.kept.kept} of ${count(rule.kept.of, 'time')}.` : 'No trade it applies to yet.'} open={open} onOpen={onOpen}>
      <Inside id={rule.key} open={open}>
        <p className="why">
          {rule.why} {rule.tradeId != null && <TextLink href={`/agent/trades/y${rule.tradeId}`}>Play it back</TextLink>}
        </p>
        <Switch on={rule.active} onFlip={active => set.mutateAsync({ key: rule.key, active })} note={set.data?.count === 'again' ? 'Its practice counts from here. Switch it back before its next trade, and nothing is lost.' : set.data?.count === 'back' ? 'Its practice goes on from where it was.' : 'It practises by it, and counts how often you keep it.'}>
          Go by it
        </Switch>
      </Inside>
    </Row>
  )
}

/** What you've drawn on charts, and what price did there since. */
function Marks({ open, onOpen }: { open: boolean; onOpen: (on: boolean) => void }) {
  const style = useHx().v.me?.agent.style
  const held = useMarksHeld(Boolean(style?.marks)).data
  if (!style) return null
  const { level, zone, trend } = style.counts
  const drew = [zone && count(zone, 'zone'), level && count(level, 'level'), trend && count(trend, 'line')].filter((x): x is string => Boolean(x))
  if (!drew.length) return <Row data-rule="marks" className="not-yours" words="Draw a level, and it trades there first." right="You haven’t drawn any" href="/trade" />
  const name = drew.length > 1 ? 'marks' : zone ? 'zones' : level ? 'levels' : 'lines'
  const came = held?.came ?? 0
  const its =
    style.tool === 'zone' && style.zoneHalf != null
      ? `Its own levels are zones too, about ${zoneWidthWords(style.zoneHalf)}.`
      : style.tool === 'level'
        ? 'It draws its own as levels, like yours, and trades at yours first.'
        : style.tool === 'trend'
          ? 'It trades at your lines where you draw them, and at levels on other pairs.'
          : 'Draw a few more of one kind, and it draws its own that way.'
  return (
    <Row
      data-rule="marks"
      words={!came ? `Price hasn’t come to your ${name} yet.` : held!.turned ? `Your ${name} turned the price ${times(held!.turned)} out of ${came}.` : `Price went through your ${name} ${came === 1 ? 'the one time it came' : `all ${came} times`}.`}
      right={`You drew ${andList(drew)}.`}
      open={open}
      onOpen={onOpen}
    >
      <Inside id="marks" open={open}>
        <p className="why">
          You drew {andList(drew)}
          {style.symbols.length > 0 && ` on ${andList(style.symbols)}`}.{held && came > 0 && heldWords(held) ? ` Price has come to them ${times(came)} since: ${heldWords(held)}.` : ''} {its}
        </p>
        <TextLink href="/trade">Draw another</TextLink>
      </Inside>
    </Row>
  )
}

/** Back to what it learned: your change goes, all of it. What that costs is said first. */
function PutBack({ r, cost, onBack }: { r: RulesView; cost: string | null; onBack: () => Promise<void> }) {
  const all = (['sides', 'entry', 'trend', 'stop', 'target'] as const).filter(f => !sameIn(f, r.taken!.change, r.learned!)).length
  return (
    <>
      {cost && <p className="why">{cost}</p>}
      <TextLink onPress={onBack}>{all > 1 ? `Put back all ${all} changes` : 'Put it back'}</TextLink>
    </>
  )
}

/** At most one, on top of its rules: your trades lean away from your change, or it found one of its own. */
function Notice({ r, pick, onPick, backCost, onBack }: { r: RulesView; pick: Pick | null; onPick: (c: Change | null) => void; backCost: string | null; onBack: () => Promise<void> }) {
  const stay = useStayEdit()
  const answer = useAnswerChange()
  const [open, setOpen] = useState(false)
  if (r.drift) {
    const d = r.drift
    return (
      <Rows className="told notice">
        <Row data-rule="drift" words={`Since your change, your ${count(d.n, 'trade')} ${d.used}.`} right="Keep your change?" open={open} onOpen={setOpen}>
          <Inside id="drift" open={open}>
            <p className="why">
              Your change: {d.yours}. What it learned from all your trades: {d.its}. It still goes by your change.{backCost && ` ${backCost}`}
            </p>
            <div className="acts">
              <Btn short doing="Keeping it" onPress={() => stay.mutateAsync()}>
                Keep my change
              </Btn>
              <Btn short soft doing="Putting it back" onPress={onBack}>
                Go by what it learned
              </Btn>
            </div>
          </Inside>
        </Row>
      </Rows>
    )
  }
  const f = r.found
  if (!f) return null
  const on = pick != null && sameEdit(pick.change, f.change)
  const days = Math.round((f.checked.to - f.checked.from) / 86_400)
  return (
    <Rows className="told notice">
      <Row data-rule="found" words="It found a change that held up." right={`${usd(f.all.pnl, { sign: true })} on the same days, not ${usd(r.run?.pnl ?? 0, { sign: true })}`} open={on} onOpen={is => onPick(is ? f.change : null)}>
        <Inside id="found" open={on}>
          <p className="why">
            {f.words}. It picked this one on {Math.round((f.picked.to - f.picked.from) / 86_400)} days, where it made {usd(f.picked.pnl, { sign: true })}, then checked it on the {days} after, which it hadn’t seen: {usd(f.checked.pnl, { sign: true })}.
          </p>
          <div className="acts">
            <Btn short soft doing="Keeping yours" onPress={() => answer.mutateAsync({ answer: 'keep' }).then(() => onPick(null))}>
              Keep mine
            </Btn>
          </div>
        </Inside>
      </Row>
    </Rows>
  )
}

const dateOf = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
/** Which days they are, under the line. */
const Days = ({ r }: { r: RulesView }) => (
  <div className="from-to">
    {r.past && (
      <>
        <time>{dateOf(r.past.from)}</time>
        <time>{dateOf(r.past.to)}</time>
      </>
    )}
  </div>
)

/** What they made there, right beside whose money that was: nobody's. */
function Result({ r, run, base, picked, onSee }: { r: RulesView; run: Run | null; base: Run | null; picked: boolean; onSee: () => void }) {
  if (r.whose === 'basics') return null
  if (!run)
    return (
      <p>
        {r.test === 'failed' ? 'It couldn’t test them on past prices just now. It tries again within 30 minutes.' : r.test === 'none' ? 'It tests them on past prices next.' : 'Testing them on the last 30 days of prices, about a minute.'}
      </p>
    )
  const other = picked && base && run !== base
  return (
    <>
      <h1 className={cx('num', run.pnl < 0 ? 'lost' : run.trades > 0 && tone(run.pnl))}>{run.trades ? usd(run.pnl, { sign: true }) : usd(0)}</h1>
      {other ? (
        <p>
          Not <span className="num">{usd(base.pnl, { sign: true })}</span> on <b>past prices</b>
        </p>
      ) : (
        <p className="which-days whole">
          {/* Which pairs, when there are more than one, its rules say themselves. */}
          <span>
            <b>Past prices</b>
            {r.past && r.past.markets.length > 0 && ` of ${r.past.markets.length > 1 ? count(r.past.markets.length, 'pair') : r.past.markets[0]}`},
          </span>{' '}
          {/* An example's days were its own: on another day they aren't the last ones. */}
          <span>{r.example && r.past ? `${dateOf(r.past.from)} to ${dateOf(r.past.to)}` : `last ${run.days} days`}, after fees</span>
        </p>
      )}
      <p className="sub whole">
        {!run.trades ? (
          'It found no trade like these in those days.'
        ) : (
          <>
            <span>
              {picked || !r.run ? count(run.trades, 'trade') : <TextLink onPress={onSee}>{count(run.trades, 'trade')}</TextLink>}
              {r.past && ` of ${cash(r.past.marginUsd)}`}, {run.wins} won.
            </span>{' '}
            {run.worstDay != null && run.worstDay < 0 && <span>Worst day {usd(run.worstDay, { sign: true })}.</span>}
          </>
        )}
      </p>
      {!picked && r.tried && <p className="sub">It tried {r.tried.n} other ways, and none held up on days it hadn’t seen.</p>}
    </>
  )
}

/** A change on its way to your money. */
function Waiting({ w }: { w: { changes: string[]; kept: string[]; n: number; need: number; pnl: number } }) {
  return (
    <p className="sub">
      Your money still goes by {andList(w.kept)}. It changes to {andList(w.changes)} after {w.need} practice trades: {w.n} so far{w.n > 0 && <>, {usd(w.pnl, { sign: true })}</>}.
    </p>
  )
}
