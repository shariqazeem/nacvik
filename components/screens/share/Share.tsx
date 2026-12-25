'use client'

import { useSearchParams } from 'next/navigation'
import { useCallback, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { useHx } from '@/components/app/state'
import { PHONE, useRing, useStage, type Id } from '@/components/stage'
import { Btn, Do, Door, Doors, Main, Page, Row, Rows, Side, Switch, TextLink, Ways, Who, Whole, Wrong, X } from '@/components/ui/kit'
import { useSetPublic } from '@/lib/client/agent'
import { failed } from '@/lib/client/failed'
import { usd } from '@/lib/client/format'
import { useChangePass, useMakePass, usePasses, type PassOut } from '@/lib/client/pass'
import { useTrades } from '../past/trades'
import { count, dayIn, dayOf, sideWords, timeOf, wholeWords } from '../past/words'
import { plain, send } from '../public/copy'
import { Names } from '../public/Names'
import { useRules } from '../rules/useRules'
import { useLasting } from '../trade/press'
import './share.css'

/**
 * Letting someone see your agent, or giving one person what it knows. The picture is its own page's; its name is typed
 * where the title stands, and that's where it stands for everyone else (../public/Someone.tsx). Everyone gets a page to
 * look at; one person gets a link to start from. Neither ever says your balance, or has your money or its unlock.
 */

type To = 'all' | 'one'
const TO = [
  ['all', 'Everyone'],
  ['one', 'One person'],
] as const satisfies readonly (readonly [To, string])[]

/** lib/agent/public.ts: 3 to 24 letters, digits or dashes, a letter or a digit at both ends. */
const NAME = /^[a-z0-9][a-z0-9-]{1,22}[a-z0-9]$/
const NO_NAME = 'A name is 3 to 24 letters, numbers or dashes, with none at the ends.'
/** A link carries this many of your trades at most, and this many wait at once (lib/agent/pass.ts). */
const CARRIED = 60
const WAITING = 10

const narrow = `(max-width: ${PHONE - 1}px)`
const onWidth = (fn: () => void) => {
  const m = window.matchMedia(narrow)
  m.addEventListener('change', fn)
  return () => m.removeEventListener('change', fn)
}

const why = (e: unknown) => (e instanceof Error && e.message ? e.message : 'That didn’t go through. Try again.')

export function Share({ to: opens = 'all' }: { to?: To }) {
  const { v } = useHx()
  const { mine, ring, climb } = useRing()
  const { me, state, example, its } = mine
  const t = useTrades()
  const rules = useRules()
  const q = useSearchParams()
  const to: To = q.get('to') === 'one' ? 'one' : q.get('to') === 'all' ? 'all' : opens
  const links = q.get('see') === 'links'
  const go = useCallback((next: Record<string, string | null>) => {
    const u = new URL(window.location.href)
    for (const [k, x] of Object.entries(next)) if (x == null) u.searchParams.delete(k)
    else u.searchParams.set(k, x)
    window.history.replaceState(null, '', u)
  }, [])

  const all = useMemo(() => new Map([t.you, t.practice, t.before, t.real].flat().map(x => [x.id, x])), [t.you, t.practice, t.before, t.real])
  const tell = useCallback(
    (id: Id) => {
      const x = all.get(String(id))
      return x ? { words: `${sideWords(x.symbol, x.side)}, ${usd(x.pnl, { sign: true })}`, href: `/agent/trades/${x.id}` } : null
    },
    [all],
  )
  // A phone has no room for the climb over a list: there your links begin beside the small ring.
  const phone = useSyncExternalStore(onWidth, () => window.matchMedia(narrow).matches, () => false)
  const alone = links && phone && !example && to === 'one'
  useStage({ place: alone ? 'corner' : 'share', ring, climb: alone ? null : climb, inside: its === 'Trading', tell })

  // ---- its name, which is the title ----
  const pub = example ? null : (v.me?.public ?? null)
  const saved = pub?.name ?? null
  const [typed, setTyped] = useState<string | null>(null)
  const name = typed ?? saved ?? ''
  const changed = saved != null && name !== saved
  const [no, setNo] = useState<string | null>(null)

  // ---- everyone ----
  const set = useSetPublic()
  const [shown, setShown] = useState(false)
  const wallet = pub ? pub.showWallet : shown
  const put = async (on: boolean) => {
    setNo(null)
    if (name && !NAME.test(name)) return setNo(NO_NAME)
    try {
      await set.mutateAsync({ on, showWallet: wallet, ...(name && name !== saved ? { name } : {}) })
      setTyped(null)
    } catch (e) {
      setNo(why(e))
    }
  }

  // ---- one person ----
  const passes = usePasses()
  const make = useMakePass()
  const change = useChangePass()
  const [follow, setFollow] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const list = passes.data?.passes ?? []
  const made = list.find(p => p.code === code && !p.revokedAt) ?? null
  const waiting = list.filter(p => !p.usedAt && !p.revokedAt).length
  const give = async () => {
    setNo(null)
    if (!NAME.test(name)) return setNo(name ? NO_NAME : 'Type your name first. They’ll see whose agent it is.')
    try {
      const { pass } = await make.mutateAsync({ follow, ...(saved ? {} : { name }) })
      setCode(pass.code)
      setTyped(null)
    } catch (e) {
      setNo(why(e))
    }
  }
  const back = async (p: PassOut) => {
    setNo(null)
    try {
      await change.mutateAsync({ revoke: p.code })
      setCode(null)
    } catch (e) {
      setNo(why(e))
    }
  }

  const late = useLasting(state !== 'here', 700)
  if (state !== 'here' || !me)
    return (
      <Page data-page="share">
        <Side>
          <Who>
            <h1>Share it</h1>
            {late && <p className="lead">{state === 'failed' ? 'Your agent didn’t load. Trying again.' : 'Reading your agent.'}</p>}
          </Who>
          <Do>
            <Main>
              <Btn href="/agent">Your agent</Btn>
            </Main>
          </Do>
        </Side>
      </Page>
    )

  const has = rules.whose !== 'basics'
  const names = <Names own you={t.you} practice={t.practice} rules={has} trading={its === 'Trading'} ring={its} />
  const pick = (
    <Ways
      name="Who it’s for"
      value={to}
      words={TO}
      onPick={x => {
        setNo(null)
        go({ to: x, see: null })
      }}
    />
  )

  if (to === 'one' && links && !example)
    return (
      <Page data-page="share" data-list>
        {!alone && names}
        <Side>
          <Who className="links">
            <h1>Your links</h1>
            <p className="lead">
              <Whole>Each is for one person, once. You can take it back until it’s used.</Whole>
            </p>
            {list.length ? (
              <Rows className="small">
                {list.map(p => (
                  <Link key={p.code} p={p} first={p === list.find(x => !x.usedAt && !x.revokedAt)} change={b => change.mutateAsync(b)} />
                ))}
              </Rows>
            ) : (
              <p className="sub">{failed(passes) ? 'They didn’t load. Trying again.' : passes.data ? 'You haven’t made one yet.' : 'Reading them.'}</p>
            )}
          </Who>
          <Do>
            <Main>
              <Btn onPress={() => go({ see: null })}>{list.length ? 'Make another' : 'Make a link'}</Btn>
            </Main>
          </Do>
        </Side>
      </Page>
    )

  const field = <Name over={to === 'one' ? 'Your name, as they’ll see it' : 'nacvik.xyz/r/'} blank={to === 'one' ? 'your-name' : 'its-name'} value={name} onValue={x => (setTyped(x), setNo(null))} onEnter={() => void (changed ? put(pub!.on) : to === 'one' ? own && !made && give() : !pub?.on && !example && put(true))} locked={to === 'one' && made != null} />
  /** Another name than it has: that comes before anything else. */
  const rename = changed && (
    <>
      <p className="aside left">{pub!.on ? `The link you shared, /r/${saved}, stops working.` : 'It stays private.'}</p>
      <Main>
        <Btn onPress={() => put(pub!.on)} doing="Changing it">
          Change its name
        </Btn>
        <X label="Put the old one back" onPress={() => (setTyped(null), setNo(null))} />
      </Main>
    </>
  )
  const start = (
    <Main>
      <Btn href="/trade">Train your own</Btn>
    </Main>
  )

  // ---- one person: only a strategy of your own passes on ----
  const learned = me.agent.learned
  const own = !example && learned?.strategy != null && learned.inherited?.keep !== 'theirs'
  if (to === 'one') {
    const n = Math.min(CARRIED, me.you.closed.length)
    const theirs = learned?.inherited?.keep === 'theirs' ? learned.inherited.name : null
    /** There's something to give, so it needs your name. */
    const can = example || own
    return (
      <Page data-page="share">
        {names}
        <Side>
          <Who>
            {can ? field : <h1>Pass it on</h1>}
            {made ? (
              <>
                <p className="lead">
                  <Whole>Your link is ready. It’s for one person, once.</Whole>
                </p>
                <p className="the-link">
                  <TextLink href={made.url} className="whole-of-it">
                    {plain(made.url)}
                  </TextLink>
                </p>
                <p className="sub">
                  {made.follow ? 'They’ll see the trades you close from now on, too. ' : ''}
                  <TextLink onPress={() => go({ see: 'links' })}>Your links</TextLink>
                </p>
              </>
            ) : (
              <>
                <p className="lead">
                  {theirs
                    ? `Your agent goes by ${theirs}’s rules now. Only rules of your own pass on.`
                    : can
                      ? wholeWords(`One person’s agent starts from what yours knows: its rules${n > 0 ? `, and your ${n < me.you.closed.length ? 'last ' : ''}${count(n, 'trade')} as lessons` : ''}. Theirs practises first, and your money stays with you.`)
                      : rules.needed > 0
                        ? wholeWords(`It passes on once it has rules of yours: after ${count(rules.needed, me.you.closed.length ? 'more trade' : 'trade')}, or in your own words.`)
                        : 'It’s writing its rules from your trades. Then you can pass them on.'}
                </p>
                {can && (
                  <Switch on={follow} onFlip={setFollow} note="Each one you close from now on, as a lesson.">
                    Share my later trades
                  </Switch>
                )}
                {list.length > 0 && (
                  <Doors>
                    <Door onPress={() => go({ see: 'links' })} short="Your links">
                      Your links{waiting > 0 && `, ${waiting} waiting`}
                    </Door>
                  </Doors>
                )}
              </>
            )}
          </Who>
          <Do>
            {pick}
            <Wrong>{no}</Wrong>
            {(can && rename) ||
              (example ? (
                start
              ) : made ? (
                <Main>
                  <Btn onPress={() => send(made.url, `${made.name}’s agent`)}>
                    <Copy />
                  </Btn>
                  <Btn soft onPress={() => back(made)} doing="Taking it back">
                    Take it back
                  </Btn>
                </Main>
              ) : theirs ? (
                <Main>
                  <Btn href="/agent/rules">Its rules</Btn>
                </Main>
              ) : !own ? (
                <Main>
                  <Btn href="/agent/words">Tell it how you trade</Btn>
                </Main>
              ) : (
                <Main>
                  <Btn onPress={give} doing="Making it" disabled={waiting >= WAITING} under={waiting >= WAITING ? `${WAITING} are waiting: take one back` : 'You can take it back until it’s used'}>
                    Make a link
                  </Btn>
                </Main>
              ))}
          </Do>
        </Side>
      </Page>
    )
  }

  const on = Boolean(pub?.on)
  return (
    <Page data-page="share">
      {names}
      <Side>
        <Who>
          {field}
          <p className="lead">{on ? 'It’s public: ' : 'Make it public, and '}anyone with the link sees its rules and the trades, yours too, with their sizes and losses. Not your balance.</p>
          <Switch
            on={wallet}
            disabled={example}
            note="Your address, and what you put in, with its Solscan link."
            onFlip={x => {
              if (!pub) return setShown(x)
              setNo(null)
              return set.mutateAsync({ on, showWallet: x }).catch(e => setNo(why(e)))
            }}
          >
            Show my wallet
          </Switch>
          <Doors>
            {on && (
              <Door href={`/r/${saved}`} short="Its page">
                See its page
              </Door>
            )}
            <Door href="/agents" short="Others in public">
              Agents in public
            </Door>
          </Doors>
        </Who>
        <Do>
          {pick}
          <Wrong>{no}</Wrong>
          {rename ||
            (example ? (
              start
            ) : on ? (
              <Main>
                <Btn onPress={() => send(pub!.url, `${saved}’s agent`)}>
                  <Copy />
                </Btn>
                <Btn soft onPress={() => put(false)} doing="Taking it off">
                  Make it private
                </Btn>
              </Main>
            ) : (
              <Main>
                <Btn onPress={() => put(true)} doing="Making it public" under="You can make it private again">
                  Make it public
                </Btn>
              </Main>
            ))}
        </Do>
      </Side>
    </Page>
  )
}

/** A phone opens its own sheet to send it with; anything else copies it. */
const Copy = () => (
  <>
    <span className="wide">Copy the link</span>
    <span className="tall">Send the link</span>
  </>
)

/** Its name, typed where the title stands: as large as it fits the column, whatever its length. */
function Name({ over, blank, value, onValue, onEnter, locked }: { over: string; blank: string; value: string; onValue: (x: string) => void; onEnter: () => void; locked?: boolean }) {
  return (
    <h1 className="naming" style={{ '--n': Math.max(blank.length, value.length) } as CSSProperties}>
      <span aria-hidden>{over}</span>
      <input
        value={value}
        onChange={e => onValue(e.target.value.toLowerCase().replace(/[\s_.]+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 24))}
        onKeyDown={e => e.key === 'Enter' && onEnter()}
        placeholder={blank}
        aria-label={over.endsWith('/') ? 'Its name' : over}
        readOnly={locked}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="done"
      />
    </h1>
  )
}

/** One of your links: whether somebody has it, and what you can still change about it. The newest that waits is open. */
function Link({ p, first, change }: { p: PassOut; first: boolean; change: (b: { revoke: string } | { code: string; follow: boolean }) => Promise<unknown> }) {
  const [open, setOpen] = useState(first)
  const [no, setNo] = useState<string | null>(null)
  const run = (b: Parameters<typeof change>[0]) => {
    setNo(null)
    return change(b).catch(e => setNo(why(e)))
  }
  const words: ReactNode = (
    <>
      {dayOf(p.madeAt)}, {timeOf(p.madeAt)}
    </>
  )
  if (p.revokedAt) return <Row className="gone" words={words} right="Taken back" />
  return (
    <Row words={words} right={<u>{p.usedAt ? `Used ${dayIn(p.usedAt)}` : 'Waiting'}</u>} open={open} onOpen={setOpen}>
      <Switch on={p.follow} onFlip={follow => run({ code: p.code, follow })} note="They see each one you close, as a lesson.">
        Share my later trades
      </Switch>
      <Wrong>{no}</Wrong>
      {!p.usedAt && (
        <div className="acts">
          <Btn short onPress={() => send(p.url, `${p.name}’s agent`)}>
            <Copy />
          </Btn>
          <Btn short soft onPress={() => run({ revoke: p.code })} doing="Taking it back">
            Take it back
          </Btn>
        </div>
      )}
    </Row>
  )
}
