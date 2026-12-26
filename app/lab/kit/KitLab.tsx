'use client'

import { useEffect, useState } from 'react'
import { Amount, Btn, cash, Col, Do, Door, Doors, Hold, Its, Main, Money, Page, Roll, Row, Rows, Say, Side, Slide, Switch, Tag, tell, TextLink, Tip, Twice, Ways, Who, Whose, X, You } from '@/components/ui/kit'
import { usd } from '@/lib/client/format'

const later = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
/** Counts what a press did, for whoever checks it from outside. */
const did = (k: string) => {
  const w = window as unknown as { __did?: Record<string, number> }
  w.__did = { ...w.__did, [k]: (w.__did?.[k] ?? 0) + 1 }
}
/** The example agent's record, from lib/example (page.tsx). */
type Its = { trades: number; wins: number; pnl: number; won: number; lost: number; odds: number; rules: number }

export function KitLab({ view, its }: { view: string; its: Its }) {
  return view === 'words' ? <AWordsPage /> : view === 'stage' ? <AStagePage its={its} /> : view === 'order' ? <AnOrder /> : <Pieces />
}

/** A page with the stage behind it. The stage isn't here yet: its place is empty. */
function AStagePage({ its }: { its: Its }) {
  const [way, setWay] = useState<'own' | 'ask'>('own')
  return (
    <Page>
      <Side>
        <Who>
          <h1>Ready</h1>
          <p className="lead">
            Luck does as well <TextLink>1 time in {its.odds}</TextLink>.
          </p>
          <p className="sub num">
            {its.wins} won {usd(its.won)} each, {its.trades - its.wins} lost {usd(its.lost)} each
          </p>
          <Doors>
            <Door href="/lab/kit?view=words">{its.rules} rules</Door>
            <Door href="/lab/kit?view=words" short={`${its.trades} trades`}>
              {its.trades} practice trades, <Money n={its.pnl} />
            </Door>
            <Door href="/lab/kit?view=words" short="Tell it">
              Tell it how you trade
            </Door>
            <Door href="/lab/kit?view=words" short="Share">
              Share it
            </Door>
            <Door href="/lab/kit?view=words">Ask it</Door>
          </Doors>
        </Who>
        <Do>
          <ul className="terms">
            <li>$25 a trade to start</li>
            <li>3× at most</li>
            <li>Its day ends at −$10</li>
            <li>One tap takes it back</li>
          </ul>
          <Ways name="How it trades" value={way} onPick={setWay} words={[['own', 'On its own'], ['ask', 'It asks me first']]} />
          <p className="real">With real money. You can lose what you put in.</p>
          <Main>
            <Hold onHeld={() => later(2500)} doing="Unlocking" sure="Press again to unlock">
              Hold to unlock
            </Hold>
          </Main>
        </Do>
      </Side>
    </Page>
  )
}

/** The way in, as it stands in the column: a step, its amount, its button. */
function AnOrder() {
  const [text, setText] = useState('50')
  const has = 312.4
  const n = Number(text)
  return (
    <Page>
      <Say>
        <h1>
          Train the agent
          <br />
          that trades for you.
        </h1>
        <p className="promise">It learns from your trades and your chart. It can’t use your money until its practice beats luck and you unlock it.</p>
      </Say>
      <Side>
        <Do>
          <Amount name="Amount in USDC" value={text} onValue={setText} />
          <p className="sub">
            Your wallet has <TextLink onPress={() => setText(String(has))}>{usd(has)}</TextLink>
          </p>
          <Main>
            <Btn once onPress={() => later(2500)} doing="Check your wallet" disabled={!(n >= 10) || n > has}>
              {n > has ? 'More than you have' : n >= 10 ? `Add ${cash(n)}` : 'Add at least $10'}
            </Btn>
            <X label="Not now" onPress={() => tell('Nothing was sent.')} />
          </Main>
        </Do>
      </Side>
    </Page>
  )
}

/** A page of words, longer than the screen. */
function AWordsPage() {
  const [open, setOpen] = useState<string | null>(null)
  const [risk, setRisk] = useState(2)
  const [lev, setLev] = useState(5)
  const [day, setDay] = useState(5)
  const [night, setNight] = useState(false)
  const row = (id: string) => ({ open: open === id, onOpen: (o: boolean) => setOpen(o ? id : null) })
  const changed = risk !== 2 || lev !== 5 || day !== 5
  return (
    <Page flow>
      <Col>
        <Tag>Example</Tag>
        <h1 className="num">
          <Roll>$1,012.40</Roll>
        </h1>
        <p className="lead">
          <Money n={3.2} /> today
        </p>
        <Rows>
          <Row words="Your limits" right="2% a trade, 5×" {...row('limits')}>
            <div className="stack">
              <Slide name="of your account at risk in a trade" value={risk} onSlide={setRisk} min={0.5} max={5} step={0.5} show={v => `${v}%`} was={2} />
              <Slide name="leverage at most" value={lev} onSlide={setLev} min={1} max={10} show={v => `${v}×`} was={5} />
              <Slide name="lost, and your day ends" value={day} onSlide={setDay} min={2} max={10} show={v => `${v}%`} was={5} />
            </div>
            <div className="acts">
              <Btn short onPress={() => later(1500)} doing="Saving" disabled={!changed}>
                Save
              </Btn>
            </div>
          </Row>
          <Row words="Trading key" right="On" {...row('key')}>
            <p>It lets Nacvik place your orders on Pacifica. It can’t withdraw.</p>
            <div className="acts">
              <Twice short soft sure="Remove it, and stop my agent" onSure={() => later(1500)} doing="Removing it">
                Remove it
              </Twice>
            </div>
          </Row>
          <Row words="Money in and out" right="4" {...row('moves')}>
            <p>$250.00 in, 14 December</p>
            <p>$40.00 out, 9 December</p>
          </Row>
          <Row words="Every trade" right="55" href="/lab/kit?view=stage" />
        </Rows>
        <Switch on={false} onFlip={() => later(900)} note="When it asks, and when a trade closes">
          Notifications
        </Switch>
        <Switch
          on={night}
          onFlip={on => {
            setNight(on)
            if (on) document.documentElement.dataset.night = '1'
            else delete document.documentElement.dataset.night
          }}
        >
          Night
        </Switch>
        <Doors>
          <Door href="/risks">Risks</Door>
          <Door href="/privacy">Privacy</Door>
          <Door onPress={() => tell('Address copied')}>Copy your address</Door>
          <Door onPress={() => {}}>Sign out</Door>
        </Doors>
      </Col>
      <Side>
        <Do>
          <p className="aside left">
            <Whose real amount={1012.4} />
          </p>
          <Main>
            <Btn onPress={() => {}}>Add USDC</Btn>
            <Btn soft onPress={() => {}}>
              Withdraw
            </Btn>
          </Main>
        </Do>
      </Side>
    </Page>
  )
}

/** Every piece, in each of its states. */
function Pieces() {
  const [n, setN] = useState(57.05)
  const [pnl, setPnl] = useState(9.4)
  const [size, setSize] = useState(100)
  const [lev, setLev] = useState(3)
  const [on, setOn] = useState(true)
  const [way, setWay] = useState<'own' | 'ask'>('own')
  const [tf, setTf] = useState('1h')
  const [kind, setKind] = useState('all')
  const [amount, setAmount] = useState('')
  const [tip, setTip] = useState(120)
  useEffect(() => {
    const t = setInterval(() => {
      setN(x => Math.round((x + (Math.random() - 0.5) * 0.4) * 100) / 100)
      setPnl(x => Math.round((x + (Math.random() - 0.48) * 1.2) * 100) / 100)
    }, 1600)
    return () => clearInterval(t)
  }, [])
  return (
    <Page flow>
      <Col style={{ width: 'min(860px, 100%)' }}>
        <h2>The kit</h2>
        <p className="sub">Every piece, in each of its states.</p>

        <div className="acts" style={{ flexWrap: 'wrap', gap: 12 }}>
          <Btn onPress={() => (did('btn'), later(3000))} doing="Placing it" data-try="btn">
            Place it
          </Btn>
          <Btn under="loses $5.17 at your stop" once onPress={() => did('once')} data-try="once">
            Open long
          </Btn>
          <Btn soft>Withdraw</Btn>
          <Btn disabled>Save</Btn>
          <Btn busy doing="Placing it">
            Place it
          </Btn>
          <Btn soft busy doing="Reading">
            Read it
          </Btn>
          <X label="Close" onPress={() => {}} />
        </div>
        <div className="acts" style={{ flexWrap: 'wrap', gap: 12, marginTop: 14 }}>
          <Hold onHeld={() => (did('hold'), later(2500))} doing="Unlocking" sure="Press again to unlock" data-try="hold">
            Hold to unlock
          </Hold>
          <Twice sure="Close now, about −$0.65" onSure={() => (did('twice'), later(2000))} doing="Closing" data-try="twice">
            Close
          </Twice>
          <Btn short>Save</Btn>
          <Btn short soft>
            Not now
          </Btn>
          <TextLink onPress={() => tell('Your agent practises on live prices.')} data-try="tell">
            Say something
          </TextLink>
        </div>

        <div className="stack" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '20px 40px' }}>
          <Slide name="You put in" value={size} onSlide={setSize} stops={[10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 300, 500]} show={v => `$${v}`} />
          <Slide name="Leverage" value={lev} onSlide={setLev} min={1} max={10} show={v => `${v}×`} was={5} />
        </div>

        <Ways name="How it trades" value={way} onPick={setWay} words={[['own', 'On its own'], ['ask', 'It asks me first']]} />
        <Ways as="frames" name="Candles" value={tf} onPick={setTf} words={[['15m', '15m'], ['1h', '1h'], ['4h', '4h'], ['1D', '1D']]} />
        <Ways as="kinds" name="Markets" value={kind} onPick={setKind} words={[['all', 'All'], ['crypto', 'Crypto'], ['stocks', 'Stocks'], ['metals', 'Metals']]} />

        <Switch on={on} onFlip={o => later(700).then(() => setOn(o))} note="When it asks, and when a trade closes">
          Notifications
        </Switch>

        <h1 className={pnl < 0 ? 'down' : 'up'} style={{ marginTop: 30 }}>
          <Roll>{usd(pnl, { sign: true })}</Roll>
        </h1>
        <p className="lead">
          SOL <Roll>{usd(n)}</Roll>, <Money n={0.43} /> on its trade, <Money n={-0.65} /> on yours, <Money n={0} /> today.
        </p>
        <p className="sub">
          <Its /> your agent, <You /> you. <Whose real={false} amount={1000} />. <Whose real amount={212.4} />.
        </p>

        <Amount name="Amount in USDC" value={amount} onValue={setAmount} />

        <div onPointerMove={e => setTip(e.clientX - e.currentTarget.getBoundingClientRect().left)} style={{ position: 'relative', height: 70, marginTop: 30, borderBottom: '1.5px solid var(--line)', pointerEvents: 'auto' }}>
          <Tip x={tip} y={70} w={860}>
            SOL long, <span className="num">+$1.20</span>
          </Tip>
        </div>

        <Rows>
          <Row words="A line that opens" right="On">
            <p>What’s under it moves down with it.</p>
          </Row>
          <Row words="A line that leads somewhere" href="/lab/kit?view=words" />
        </Rows>
        <Doors>
          <Door href="/lab/kit?view=stage">A page with the stage</Door>
          <Door href="/lab/kit?view=words">A page of words</Door>
          <Door href="/lab/kit?view=order">A step</Door>
        </Doors>
      </Col>
    </Page>
  )
}
