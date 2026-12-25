'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { LAMPORTS_PER_SOL, PublicKey, VersionedTransaction } from '@solana/web3.js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { usdcAccountOf } from '@/lib/live/deposit'
import { shortWallet, usd } from '@/lib/client/format'
import { useSession } from '@/lib/client/hooks'
import type { AgentOpenResult, Built, Check, LabState, MustFailResult, Sent, Step } from '@/lib/phoenix/lab'
import { Out } from '../screens/legal/Doc'
import { Amount, Btn, Col, cx, Do, Main, Page, Side, tell, Who } from '../ui/kit'
import { useSignIn, type WalletBox } from '../wallet/Wallet'
import './lab.css'

/**
 * The Phoenix lab: the founder runs docs/phoenix-test.md here, one step at a time, on mainnet. Each step
 * says what it does and what it costs, has one button, shows the transaction on Solscan, and then shows
 * the read-only proof from the chain. The checks that must fail are simulations; a refusal is the pass.
 */

const NEED_USDC = 25
const NEED_SOL = 0.05

type Result = { at: number; ok: boolean; text: string; signature?: string; checks?: Check[] }
type Results = Partial<Record<string, Result>>

const fromB64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))
const toB64 = (b: Uint8Array) => {
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s)
}
const txUrl = (sig: string) => `https://solscan.io/tx/${sig}`
const accountUrl = (a: string) => `https://solscan.io/account/${a}`
const sol4 = (n: number | null | undefined) => (n == null ? '…' : `${n.toFixed(4)} SOL`)

async function lab<T>(name: string, body: unknown = {}): Promise<T> {
  const r = await fetch(`/api/phoenix/lab/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (r.status === 404) throw new Error('The lab is off on this server.')
  const out = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error((out as { error?: string }).error ?? `Request failed (${r.status})`)
  return out as T
}

function useResults(wallet: string | null) {
  const storageKey = wallet ? `nacvik.phoenixLab.${wallet}` : null
  const [results, setResults] = useState<Results>({})
  useEffect(() => {
    if (!storageKey) {
      setResults({})
      return
    }
    try {
      setResults(JSON.parse(localStorage.getItem(storageKey) ?? '{}') as Results)
    } catch {
      setResults({})
    }
  }, [storageKey])
  const save = useCallback(
    (id: string, r: Result) =>
      setResults(prev => {
        const next = { ...prev, [id]: r }
        try {
          if (storageKey) localStorage.setItem(storageKey, JSON.stringify(next))
        } catch {}
        return next
      }),
    [storageKey],
  )
  return [results, save] as const
}

const friendly = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e)
  return /reject|cancel|denied|declined/i.test(m) ? 'Cancelled in your wallet.' : m.slice(0, 400)
}

export function PhoenixLab() {
  const session = useSession()
  const { open: signIn, busy: signingIn, wallet: walletNow } = useSignIn()
  const [box, setBox] = useState<WalletBox | null>(null)
  useEffect(() => {
    const look = () => void walletNow().then(setBox, () => {})
    look()
    const id = setInterval(look, 1_000)
    return () => clearInterval(id)
  }, [walletNow])
  const { publicKey, connected, signTransaction } = box?.wallet ?? { publicKey: null, connected: false, signTransaction: undefined }
  const connection = box?.connection
  const qc = useQueryClient()
  const wallet = session.data?.wallet && !session.data.guest ? session.data.wallet : null
  const [results, save] = useResults(wallet)
  const [busy, setBusy] = useState<string | null>(null)
  const [typed, setTyped] = useState(String(NEED_USDC))
  const amount = Math.min(100, Number(typed) || 0)

  const st = useQuery({ queryKey: ['phoenix-lab', wallet], queryFn: () => lab<LabState>('state'), enabled: Boolean(wallet), refetchInterval: 15_000 })
  // Your wallet's balances, read through this app's /api/solana proxy (the wallet adapter's connection).
  const balances = useQuery({
    queryKey: ['phoenix-lab-balances', wallet],
    enabled: Boolean(wallet && connection),
    refetchInterval: 15_000,
    queryFn: async () => {
      const owner = new PublicKey(wallet!)
      const [lamports, usdc] = await Promise.all([
        connection!.getBalance(owner),
        connection!.getTokenAccountBalance(usdcAccountOf(owner)).then(b => Number(b.value.uiAmount ?? 0), () => 0),
      ])
      return { sol: lamports / LAMPORTS_PER_SOL, usdc }
    },
  })
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['phoenix-lab'] })
    qc.invalidateQueries({ queryKey: ['phoenix-lab-balances'] })
  }

  const sameWallet = connected && publicKey?.toBase58() === wallet
  const canSign = Boolean(wallet && sameWallet && signTransaction)

  const run = async (id: string, fn: () => Promise<Omit<Result, 'at'>>): Promise<Result> => {
    setBusy(id)
    let r: Result
    try {
      r = { ...(await fn()), at: Date.now() }
      if (!r.ok) tell(r.text.slice(0, 160), 'error')
    } catch (e) {
      r = { ok: false, text: friendly(e), at: Date.now() }
      tell(r.text.slice(0, 160), 'error')
    } finally {
      setBusy(null)
      refresh()
      setTimeout(refresh, 4_000)
    }
    save(id, r)
    return r
  }

  /** Build on the server, check its simulation, sign in the wallet, send. */
  const signed = (id: string, step: Step, opts: { amount?: number } = {}) =>
    run(id, async () => {
      if (!wallet) throw new Error('Connect your wallet first.')
      if (!sameWallet) throw new Error('Connect the same wallet you signed in with.')
      if (!signTransaction) throw new Error('This wallet can’t sign transactions here. Use Phantom, Solflare or Backpack.')
      const built = await lab<Built>('build', { step, ...opts })
      if (!built.simulation.ok) throw new Error(`The simulation failed, so nothing was sent: ${built.simulation.err}`)
      const tx = await signTransaction(VersionedTransaction.deserialize(fromB64(built.tx)))
      const sent = await lab<Sent>(built.via, { tx: toB64(tx.serialize()) })
      if (sent.err) return { ok: false, text: `Failed onchain: ${sent.err}`, signature: sent.signature }
      return { ok: sent.confirmed, text: sent.confirmed ? built.note : 'Sent, but not confirmed within a minute. Check Solscan.', signature: sent.signature }
    })

  /** After the revoke: the old agent key tries an action it could do before, and has to be refused. */
  const revokeCheck = () =>
    run('revokeCheck', async () => {
      const r = await lab<MustFailResult>('must-fail', { phase: 'revoked' })
      if (!r.ready) throw new Error(r.reason ?? 'Not ready.')
      const c = r.checks[0]
      return { ok: c.pass, text: c.pass ? `The old agent key is refused: ${c.err}.` : `The old agent key wasn’t refused: ${c.err ?? 'it went through'}.`, checks: r.checks }
    })

  const s = st.data
  const sub0 = s?.subaccounts.find(x => x.index === 0)
  const position = s?.subaccounts.flatMap(x => x.positions).find(p => p.symbol === 'SOL')
  const stops = s?.subaccounts.flatMap(x => x.stops) ?? []
  const activeStop = stops.find(x => /active/i.test(x.status))
  const allYours = Boolean(s?.subaccounts.filter(x => x.exists).length && s.subaccounts.filter(x => x.exists).every(x => x.tradingKeyIs === 'you'))
  const delegated = s?.account.exists && s.account.tradingKeyIs === 'agent'
  const registered = Boolean(s?.account.exists)
  const ready = Boolean(s?.account.exists && s.account.capabilities.ready)
  const deposited = (sub0?.collateralUsdc ?? 0) > 0
  const mf = results.mustfail?.checks ?? []
  const check = (id: Check['id']) => mf.find(c => c.id === id)

  const bal = balances.data
  const solNeed = registered ? 0.01 : NEED_SOL
  const lowSol = bal != null && bal.sol < solNeed
  const lowUsdc = bal != null && !deposited && bal.usdc < NEED_USDC

  return (
    <Page flow className="doc lab">
      <Col>
        <h1>Phoenix lab</h1>
        <p className="lead">
          Your agent gets the trading key to your account on Phoenix, an onchain perps exchange. It can trade. It can’t withdraw. You take the key back with one signature. Each step proves one of those, on
          mainnet.
        </p>

        <Card
          n={0}
          title="Make your agent and give it gas"
          line="Makes your agent’s key on our server and sends it 0.01 SOL from your wallet for its transaction fees."
          cost="0.01 SOL, plus a network fee"
          result={results.fund}
          proof={s?.agent ? { ok: (s.agent.sol ?? 0) >= 0.009, text: `Agent ${shortWallet(s.agent.address)} holds ${sol4(s.agent.sol)}.` } : null}
        >
          <Press onPress={() => signed('fund', 'fund')} disabled={!canSign || busy !== null}>
            {busy === 'fund' ? 'Check your wallet…' : 'Make key and send 0.01 SOL'}
          </Press>
        </Card>

        <Card
          n={1}
          title="Create your Phoenix account"
          line="Phoenix builds the registration; you sign it as the fee payer and Phoenix’s onboarder co-signs to switch trading on."
          cost="About 0.0084 SOL rent for a 32-position account, plus a network fee"
          result={results.register}
          proof={
            s?.account.exists ? { ok: ready, text: `${s.account.size.toLocaleString()} bytes, ${s.account.maxPositions} positions. Capability flags ${s.account.flags}: ${ready ? 'trading, deposits and withdrawals on' : 'not switched on yet'}. Delegate swaps ${s.account.delegateSwapsOff ? 'off' : 'on'}. Trading key: ${s.account.tradingKeyIs}.` } : null
          }
        >
          <Press onPress={() => signed('register', 'register')} disabled={!canSign || busy !== null || ready}>
            {busy === 'register' ? 'Check your wallet…' : ready ? 'Created' : 'Create account'}
          </Press>
        </Card>

        <Card
          n={2}
          title="Deposit USDC"
          line="Moves USDC from your wallet into your Phoenix account. Ember converts it 1:1 into Phoenix USDC on the way in and back on the way out."
          cost={`${amount} USDC, plus about 0.0015 SOL once for the Phoenix USDC token account`}
          result={results.deposit}
          proof={sub0?.collateralUsdc != null && registered ? { ok: deposited, text: `${usd(sub0.collateralUsdc)} in your Phoenix account.` } : null}
        >
          <p>
            <Amount name="USDC to deposit" value={typed} onValue={setTyped} />
          </p>
          <Press onPress={() => signed('deposit', 'deposit', { amount })} disabled={!canSign || busy !== null || !ready || !(amount > 0)}>
            {busy === 'deposit' ? 'Check your wallet…' : `Deposit ${amount} USDC`}
          </Press>
        </Card>

        <Card
          n={3}
          title="Connect your agent"
          line="Makes your agent’s key the trading key (position authority) on your account. Your wallet stays the owner; the agent doesn’t sign this."
          cost="A network fee"
          result={results.delegate}
          proof={s?.account.exists ? { ok: Boolean(delegated), text: `Trading key: ${s.account.tradingKeyIs}${delegated ? ` (${shortWallet(s.account.tradingKey)})` : ''}.` } : null}
        >
          <Press onPress={() => signed('delegate', 'delegate')} disabled={!canSign || busy !== null || !ready || !s?.agent || Boolean(delegated)}>
            {busy === 'delegate' ? 'Check your wallet…' : delegated ? 'Connected' : 'Connect agent'}
          </Press>
        </Card>

        <Card
          n={4}
          title="Your agent opens a trade with a stop"
          line="The agent buys 0.10 SOL at market and places a stop 5% below on Phoenix, in one transaction signed by the agent alone. You sign nothing."
          cost="Paid by the agent: about 0.0057 SOL rent for the stop account (once) and fees. A 0.10 SOL position (about $7) at a 0.035% taker fee."
          result={results.open}
          proof={
            registered
              ? {
                  ok: Boolean(position && activeStop),
                  text: position ? `Long ${position.size ?? '?'} SOL from ${usd(position.entryUsd)}. ${activeStop ? `Stop at ${usd(activeStop.priceUsd)} (${activeStop.status}).` : 'No active stop yet.'}` : 'No SOL position.',
                }
              : null
          }
        >
          <Press
            onPress={() =>
              run('open', async () => {
                const r = await lab<AgentOpenResult>('agent-open')
                if (r.err) return { ok: false, text: `Failed onchain: ${r.err}`, signature: r.signature }
                return { ok: r.confirmed, text: `Bought ${r.size} SOL with a limit of $${r.limitUsd} (mark $${r.markUsd.toFixed(2)}); stop at $${r.stopUsd}.`, signature: r.signature }
              })
            }
            disabled={!wallet || busy !== null || !delegated || Boolean(position)}
          >
            {busy === 'open' ? 'Agent is signing…' : position ? 'Open' : 'Agent: open with stop'}
          </Press>
        </Card>

        <MustFail n={5} title="Must fail: the agent withdraws" line="The agent signs a 1 USDC withdrawal from your account. Phoenix has to refuse it." check={check('withdraw')} />
        <MustFail n={6} title="Must fail: the agent moves USDC to another wallet’s account" line="The agent moves 1 USDC from your account to a Phoenix account another wallet owns. Phoenix has to refuse it." check={check('transfer')} />
        <MustFail n={7} title="Must fail: the agent hands its key on" line="The agent tries to set a different trading key on your account. Phoenix has to refuse it." check={check('redelegate')}>
          <Press
            onPress={() =>
              run('mustfail', async () => {
                const r = await lab<MustFailResult>('must-fail', { phase: 'delegated' })
                if (!r.ready) throw new Error(r.reason ?? 'Not ready.')
                const passed = r.checks.every(c => c.pass)
                return { ok: passed, text: passed ? 'All three refused, and the agent’s allowed action went through.' : 'Not all checks passed. Read each one.', checks: r.checks }
              })
            }
            disabled={!wallet || busy !== null || !delegated}
          >
            {busy === 'mustfail' ? 'Simulating…' : 'Run steps 5 to 7'}
          </Press>
          {check('control') && <CheckLine check={check('control')!} />}
          {results.mustfail && !results.mustfail.checks && <p className="down">{results.mustfail.text}</p>}
        </MustFail>

        <Card
          n={8}
          title="Phoenix holds the stop (optional)"
          line="Nothing to press. If SOL’s mark price falls to the stop, Phoenix’s keeper closes the position. Neither you nor the agent signs that."
          cost="Free"
          proof={
            activeStop
              ? { ok: true, text: `Phoenix holds a stop at ${usd(activeStop.priceUsd)}; SOL’s mark is ${s?.markUsd != null ? usd(s.markUsd) : '…'}.` }
              : results.open?.ok && !position
                ? { ok: true, text: 'The position is closed. If you didn’t close it in step 10, Phoenix’s stop did.' }
                : null
          }
        />

        <Card
          n={9}
          title="Take the key back"
          line="Sets your own wallet as the trading key on every subaccount, in one transaction. Then the old agent key is tried again, and has to be refused."
          cost="A network fee"
          result={results.revoke}
          proof={
            s?.account.exists ? { ok: allYours && Boolean(results.revokeCheck?.ok), text: `${allYours ? 'Trading key: you, on every subaccount.' : `Trading key: ${s.account.tradingKeyIs}.`}${results.revokeCheck ? ` ${results.revokeCheck.text}` : ''}` } : null
          }
        >
          <div className="acts">
            <Press
              onPress={async () => {
                const r = await signed('revoke', 'revoke')
                if (!r.ok) return
                await new Promise(done => setTimeout(done, 1500))
                await revokeCheck()
              }}
              disabled={!canSign || busy !== null || !registered || allYours}
            >
              {busy === 'revoke' ? 'Check your wallet…' : allYours ? 'Key is yours' : 'Take the key back'}
            </Press>
            <Press soft onPress={() => revokeCheck()} disabled={!wallet || busy !== null || !allYours || !s?.agent}>
              {busy === 'revokeCheck' ? 'Simulating…' : 'Try the old key'}
            </Press>
          </div>
        </Card>

        <Card
          n={10}
          title="Close and withdraw"
          line="Closes any open position at market (reduce-only), then withdraws your USDC from Phoenix to your wallet."
          cost="A 0.035% taker fee to close. Phoenix may keep 0.50 USDC on a withdrawal."
          result={results.withdraw ?? results.close}
          proof={
            registered ? { ok: !position && (sub0?.collateralUsdc ?? 0) < 0.01, text: `${position ? `Still open: ${position.size} SOL.` : 'No open position.'} ${usd(sub0?.collateralUsdc ?? 0)} left in Phoenix; ${bal ? `${bal.usdc.toFixed(2)} USDC` : '…'} in your wallet.` } : null
          }
        >
          <div className="acts">
            <Press onPress={() => signed('close', 'close')} disabled={!canSign || busy !== null || !position}>
              {busy === 'close' ? 'Check your wallet…' : 'Close position'}
            </Press>
            <Press onPress={() => signed('withdraw', 'withdraw')} disabled={!canSign || busy !== null || !deposited || Boolean(position)}>
              {busy === 'withdraw' ? 'Check your wallet…' : 'Withdraw all'}
            </Press>
          </div>
          {results.close && results.withdraw && <ResultLine r={results.close} />}
        </Card>

        <p className="sub">
          The agent’s key lives encrypted on our server and signs only trades. Every simulation runs Phoenix’s live program without a signature, so nothing lands. Results stay in this browser.
        </p>
      </Col>
      <Side>
        <Who>
          {wallet ? (
            <>
              <p className="num">
                <Out href={accountUrl(wallet)}>{shortWallet(wallet)}</Out>
              </p>
              <p className="sub num">
                <span className={cx(lowSol && 'down')}>{bal ? bal.sol.toFixed(4) : '…'} SOL</span>, <span className={cx(lowUsdc && 'down')}>{bal ? bal.usdc.toFixed(2) : '…'} USDC</span>
              </p>
              {bal && (
                <p className="sub">
                  {lowSol || lowUsdc
                    ? `Below what the test needs. ${lowSol ? `Have at least ${solNeed} SOL for rent, fees${registered ? '' : ' and the agent’s 0.01 SOL'} (add ${(solNeed - bal.sol).toFixed(3)} SOL). ` : ''}${lowUsdc ? `The deposit is about ${NEED_USDC} USDC (add ${(NEED_USDC - bal.usdc).toFixed(2)} USDC, or deposit less in step 2).` : ''}`
                    : deposited
                      ? 'Your USDC for the test is in your Phoenix account.'
                      : `Enough for the test: about ${NEED_USDC} USDC and ${NEED_SOL} SOL.`}
                </p>
              )}
              {s && (
                <p className="sub num">
                  Phoenix {s.exchange ? `${s.exchange.active ? 'active' : 'not active'}${s.exchange.gated ? ', gated' : ''}` : 'status unknown'}. SOL mark {s.markUsd != null ? usd(s.markUsd) : '…'}.
                  {s.agent && (
                    <>
                      {' '}
                      Agent <Out href={accountUrl(s.agent.address)}>{shortWallet(s.agent.address)}</Out>.
                    </>
                  )}
                  {s.account.exists && (
                    <>
                      {' '}
                      Phoenix account <Out href={accountUrl(s.account.address)}>{shortWallet(s.account.address)}</Out>.
                    </>
                  )}
                </p>
              )}
              {s?.error && registered && <p className="sub down">Phoenix’s API didn’t answer: {s.error}</p>}
            </>
          ) : (
            <p className="lead">Connect the wallet you’ll test with. You sign one message to sign in, then each step asks before anything is sent.</p>
          )}
        </Who>
        <Do>
          <p className="aside real">Real USDC. Only what’s in your Nacvik trading account on Phoenix is at risk. Withdrawals always need your wallet.</p>
          {!(wallet && sameWallet) && (
            <Main>
              <Btn onPress={signIn} disabled={signingIn}>
                {signingIn ? 'Check your wallet…' : !wallet ? 'Connect wallet' : connected ? 'Switch to this wallet' : 'Connect wallet to sign'}
              </Btn>
            </Main>
          )}
        </Do>
      </Side>
    </Page>
  )
}

const Press = (p: { children: ReactNode; onPress: () => unknown; disabled?: boolean; soft?: boolean }) => <Btn short {...p} />

/** One step: what it does, what it costs, its button, what came of it, and what the chain says now. */
function Card({ n, title, line, cost, result, proof, children }: { n: number; title: string; line: string; cost: string; result?: Result; proof?: { ok: boolean; text: string } | null; children?: ReactNode }) {
  return (
    <section>
      <h2>
        {n}. {title}
      </h2>
      <p>{line}</p>
      <p className="sub">{cost}</p>
      {children}
      {result && <ResultLine r={result} />}
      {proof && (
        <p className={cx(!proof.ok && 'grey')}>
          <b>{proof.ok ? 'Onchain now, as it should be: ' : 'Onchain now: '}</b>
          {proof.text}
        </p>
      )}
    </section>
  )
}

function ResultLine({ r }: { r: Result }) {
  return (
    <p className={cx(!r.ok && 'down')}>
      {r.ok ? 'Done. ' : ''}
      {r.text}
      {r.signature && (
        <>
          {' '}
          <Out href={txUrl(r.signature)}>View on Solscan</Out>
        </>
      )}
    </p>
  )
}

function MustFail({ n, title, line, check, children }: { n: number; title: string; line: string; check?: Check; children?: ReactNode }) {
  const said = check && (check.pass ? `Refused, as it should be: ${check.err}.` : check.err ? `Failed, but not for the right reason: ${check.err}.` : `It went through in the simulation. ${check.note ?? ''}`)
  return (
    <Card n={n} title={title} line={line} cost="Free. Simulated: nothing is signed or sent." proof={check ? { ok: check.pass, text: said! } : null}>
      {check && <CheckLine check={check} quiet />}
      {children}
    </Card>
  )
}

function CheckLine({ check, quiet }: { check: Check; quiet?: boolean }) {
  return (
    <>
      {!quiet && (
        <p className={cx(!check.pass && 'down')}>
          <b>{check.pass ? 'Pass. ' : 'Not passed. '}</b>
          {check.label}: {check.expect === 'ok' ? (check.err ? `refused (${check.err})` : 'went through') : (check.err ?? 'went through')}.
        </p>
      )}
      {check.note && <p className="sub num">{check.note}</p>}
      {check.logs.length > 0 && <pre>{check.logs.slice(-3).join('\n')}</pre>}
    </>
  )
}
