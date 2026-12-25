import { ComputeBudgetProgram, LAMPORTS_PER_SOL, PublicKey, SendTransactionError, SystemProgram, TransactionMessage, VersionedTransaction, type TransactionInstruction } from '@solana/web3.js'
import { deadline } from '@/lib/deadline'
import {
  HAWKEYE_SIMULATION_FEE_PAYER,
  OrderFlags,
  Side,
  buildDelegateTraderIx,
  buildTakeProfitStopLossTriggerOrders,
  buildTransferCollateralIx,
  getPhoenixConditionalOrdersAddress,
  getPhoenixTraderSubaccountAddress,
  priceUsdToTicksWithMarketParams,
  type Authority,
  type ExchangeStateSnapshot,
  type Symbol as PhoenixSymbol,
  type TraderStateSnapshot,
} from '@ellipsis-labs/rise'
import { usdcAccountOf } from '@/lib/live/deposit'
import { agentKeypair, phoenixAgent, phoenixAgentOf } from './agent'
import { PHOENIX_API, phoenix, rpc } from './client'
import {
  PHOENIX_PROGRAM,
  TRADER_HEADER_LEN,
  capabilitiesOf,
  checkRegister,
  decodeTraderHeader,
  delegateSwapsOff,
  errorText,
  feePayerOf,
  fromApi,
  fromBase64,
  fromKit,
  isSignedAt,
  lotsToUnits,
  shortLogs,
  signersOf,
  ticksToUsd,
  toBase64,
  v0,
  type KitInstruction,
  type TraderHeader,
} from './tx'

/**
 * The Phoenix lab: the founder's test of delegated trading on Phoenix, step by step (docs/phoenix-test.md).
 * The founder's wallet signs everything that moves money in or out; the agent key (made and kept on the
 * server) signs only trades; the "must fail" checks are simulations, so nothing is sent for them.
 *
 * Transactions for the wallet are unsigned v0 transactions (base64) with the wallet as fee payer, so the
 * browser can deserialize them and sign with the wallet adapter's signTransaction.
 */

export const LAB = {
  symbol: 'SOL',
  orderSol: '0.10',
  stopBelow: 0.05,
  buySlippage: 0.01,
  closeSlippage: 0.02,
  fundAgentSol: 0.01,
  maxPositions: 32,
  depositDefault: 25,
  depositMax: 100,
  tpslCapacity: 8,
} as const

export type Step = 'fund' | 'register' | 'deposit' | 'delegate' | 'revoke' | 'close' | 'withdraw'
export const STEPS: readonly Step[] = ['fund', 'register', 'deposit', 'delegate', 'revoke', 'close', 'withdraw']
export const isStep = (s: unknown): s is Step => typeof s === 'string' && (STEPS as readonly string[]).includes(s)

export type Sim = { ok: boolean; err: string | null; logs: string[] }
export type Built = { step: Step; tx: string; feePayer: string; signers: string[]; note: string; simulation: Sim; via: 'broadcast' | 'send-register' }
export type Sent = { signature: string; confirmed: boolean; err: string | null }
export type Check = { id: 'withdraw' | 'transfer' | 'redelegate' | 'control'; label: string; expect: 'fail' | 'ok'; err: string | null; logs: string[]; pass: boolean; note?: string }

// The SDK brands its address types; the lab hands it plain base58 strings (and arrays of them).
const brand = (s: unknown) => s as never
const auth = (s: string) => s as Authority
const sym = (s: string) => s as PhoenixSymbol
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const sol = (lamports: number | null) => (lamports == null ? null : lamports / LAMPORTS_PER_SOL)

const priority = (units: number) => [ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 })]

/** Read-only: the program runs the transaction against live state; no signature is checked and nothing lands. */
async function simulate(tx: VersionedTransaction): Promise<Sim> {
  const r = await rpc().simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' })
  const err = r.value.err
  return { ok: err == null, err: err == null ? null : errorText(err, r.value.logs), logs: shortLogs(r.value.logs) }
}

async function send(tx: VersionedTransaction): Promise<string> {
  try {
    return await rpc().sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 })
  } catch (e) {
    if (e instanceof SendTransactionError) {
      const logs = e.logs ?? []
      throw new Error(`Solana refused the transaction: ${errorText(e.transactionError.message, logs)}${logs.length ? ` · ${shortLogs(logs, 3).join(' · ')}` : ''}`)
    }
    throw e
  }
}

async function waitFor(signature: string, timeoutMs = 60_000): Promise<Sent> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    const s = (await rpc().getSignatureStatuses([signature])).value[0]
    if (s?.err) {
      const t = await rpc().getTransaction(signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }).catch(() => null)
      return { signature, confirmed: false, err: errorText(s.err, t?.meta?.logMessages ?? null) }
    }
    if (s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized') return { signature, confirmed: true, err: null }
    await new Promise(r => setTimeout(r, 1500))
  }
  return { signature, confirmed: false, err: null }
}

async function markPrice(symbol: string): Promise<number> {
  const [ok, j] = await deadline(8_000, async signal => {
    const r = await fetch(`${PHOENIX_API}/v1/market/${encodeURIComponent(symbol)}/mark-price`, { cache: 'no-store', signal })
    return [r.ok, (await r.json().catch(() => null)) as { markPrice?: { price?: number } } | null] as const
  })
  const p = j?.markPrice?.price
  if (!ok || typeof p !== 'number' || !(p > 0)) throw new Error(`Couldn’t read ${symbol}’s mark price from Phoenix.`)
  return p
}

async function exchangeKeys(): Promise<ExchangeStateSnapshot> {
  return (await phoenix().exchange.ready()).exchange
}

async function marketOf(symbol: string) {
  await phoenix().exchange.ready()
  const m = phoenix().exchange.market(symbol)
  if (!m) throw new Error(`Phoenix has no ${symbol} market.`)
  return m
}

/** A USD price on the market's tick, as a string with the tick's decimals. */
function priceAt(usd: number, m: { tickSize: number; baseLotsDecimals: number }, round: 'up' | 'down'): string {
  const tick = ticksToUsd(1, m)
  const ticks = round === 'up' ? Math.ceil(usd / tick - 1e-9) : Math.floor(usd / tick + 1e-9)
  const decimals = Math.max(0, Math.ceil(-Math.log10(tick) - 1e-9))
  return (ticks * tick).toFixed(decimals)
}

/** Quote collateral as Phoenix reports it (native units; a decimal string from some servers), in USDC. */
const usdcOf = (v: string | number | undefined | null) => {
  if (v == null) return 0
  const s = String(v)
  return s.includes('.') ? Number(s) : Number(s) / 1e6
}

const traderAddressOf = (wallet: string, sub = 0) => getPhoenixTraderSubaccountAddress({ authority: auth(wallet), traderPdaIndex: 0, subaccountIndex: sub }) as Promise<string>

type HeaderRead = { sub: number; address: string; exists: false } | { sub: number; address: string; exists: true; size: number; header: TraderHeader }

async function headersOf(wallet: string, subs: number[]): Promise<HeaderRead[]> {
  const addresses = await Promise.all(subs.map(s => traderAddressOf(wallet, s)))
  const infos = await rpc().getMultipleAccountsInfo(addresses.map(a => new PublicKey(a)))
  return subs.map((sub, i) => {
    const info = infos[i]
    if (!info || info.owner.toBase58() !== PHOENIX_PROGRAM || info.data.length < TRADER_HEADER_LEN) return { sub, address: addresses[i], exists: false }
    return { sub, address: addresses[i], exists: true, size: info.data.length, header: decodeTraderHeader(info.data) }
  })
}

async function snapshotOf(wallet: string): Promise<TraderStateSnapshot> {
  return (await phoenix().api.traders().getTraderStateSnapshot(wallet, { traderPdaIndex: 0 })).snapshot
}

function requireFounderSigned(tx: VersionedTransaction, wallet: string) {
  if (feePayerOf(tx) !== wallet) throw new Error('This transaction’s fee payer isn’t your signed-in wallet.')
  if (!isSignedAt(tx, 0)) throw new Error('This transaction isn’t signed by your wallet.')
}

// ---------------------------------------------------------------------------------------------------
// (a) Transactions the founder's wallet signs

export async function buildStep(wallet: string, step: Step, opts: { amount?: number } = {}): Promise<Built> {
  const founder = new PublicKey(wallet)
  const done = async (ixs: TransactionInstruction[], note: string, via: Built['via'] = 'broadcast'): Promise<Built> => {
    const { blockhash } = await rpc().getLatestBlockhash('confirmed')
    const tx = v0(founder, blockhash, ixs)
    return { step, tx: toBase64(tx.serialize()), feePayer: wallet, signers: signersOf(tx), note, simulation: await simulate(tx), via }
  }

  switch (step) {
    case 'fund': {
      const agent = phoenixAgent(wallet)
      const transfer = SystemProgram.transfer({ fromPubkey: founder, toPubkey: new PublicKey(agent.address), lamports: Math.round(LAB.fundAgentSol * LAMPORTS_PER_SOL) })
      return done([...priority(10_000), transfer], `Sends ${LAB.fundAgentSol} SOL to your agent (${agent.address}) for its transaction fees.`)
    }
    case 'register': {
      // Exactly Phoenix's instructions, nothing added: the API checks the transaction before it co-signs.
      const r = await phoenix().api.exchange().buildRegisterIxs({ traderAuthority: wallet, txFeePayer: wallet, maxPositions: LAB.maxPositions })
      const ixs = r.instructions.map(fromApi)
      checkRegister(ixs, wallet)
      const note = r.includeRegisterTrader
        ? `Creates your Phoenix account (${r.traderPda}, ${r.maxPositions} positions) and switches trading on. Phoenix’s onboarder (${r.traderOnboarder}) co-signs.`
        : `Your Phoenix account exists; this switches trading on. Phoenix’s onboarder (${r.traderOnboarder}) co-signs.`
      return done(ixs, note, 'send-register')
    }
    case 'deposit': {
      const usdc = opts.amount ?? LAB.depositDefault
      if (!(usdc > 0) || usdc > LAB.depositMax) throw new Error(`Deposit more than 0 and at most ${LAB.depositMax} USDC in the lab.`)
      const d = await phoenix().ixs.buildDepositIxs({ authority: auth(wallet), amount: BigInt(Math.round(usdc * 1_000_000)), traderPdaIndex: 0, traderSubaccountIndex: 0 })
      return done([...priority(200_000), ...d.instructions.map(fromKit)], `Moves ${usdc} USDC from your wallet into your Phoenix account; Ember converts it 1:1 to Phoenix USDC.`)
    }
    case 'delegate': {
      const agent = phoenixAgentOf(wallet)
      if (!agent) throw new Error('Make your agent first (step 0).')
      const ix = await phoenix().ixs.buildDelegateTrader({ traderWallet: auth(wallet), traderPdaIndex: 0, traderSubaccountIndex: 0, newPositionAuthority: brand(agent.address) })
      return done([...priority(30_000), fromKit(ix)], `Makes your agent (${agent.address}) the trading key on your Phoenix account. Your wallet stays the owner.`)
    }
    case 'revoke': {
      const snap = await snapshotOf(wallet).catch(() => null)
      const subs = Array.from(new Set([0, ...(snap?.subaccounts.map(s => s.subaccountIndex) ?? [])])).sort((a, b) => a - b)
      const live = (await headersOf(wallet, subs)).filter(h => h.exists).map(h => h.sub)
      if (!live.length) throw new Error('No Phoenix account to take the key back from.')
      const ixs = await Promise.all(live.map(sub => phoenix().ixs.buildDelegateTrader({ traderWallet: auth(wallet), traderPdaIndex: 0, traderSubaccountIndex: sub, newPositionAuthority: brand(wallet) })))
      return done([...priority(30_000 + 20_000 * live.length), ...ixs.map(fromKit)], `Sets your own wallet as the trading key on ${live.length === 1 ? 'your account' : `all ${live.length} subaccounts`}, in one transaction.`)
    }
    case 'close': {
      const snap = await snapshotOf(wallet)
      const ixs: TransactionInstruction[] = []
      const parts: string[] = []
      for (const s of snap.subaccounts) {
        for (const p of s.positions) {
          const lots = BigInt(p.basePositionLots)
          if (lots === 0n) continue
          const m = await marketOf(p.symbol)
          const mark = await markPrice(p.symbol)
          const long = lots > 0n
          const units = lotsToUnits(long ? lots : -lots, m.baseLotsDecimals)
          const limit = priceAt(mark * (long ? 1 - LAB.closeSlippage : 1 + LAB.closeSlippage), m, long ? 'down' : 'up')
          const packet = await phoenix().ixs.orderPackets.buildMarketOrderPacket({ symbol: p.symbol, side: long ? Side.Ask : Side.Bid, baseUnits: String(units), priceLimitUsd: limit, orderFlags: OrderFlags.ReduceOnly })
          ixs.push(fromKit(await phoenix().ixs.placeMarketOrder({ authority: auth(wallet), symbol: sym(p.symbol), orderPacket: packet, traderPdaIndex: 0, traderSubaccountIndex: s.subaccountIndex })))
          parts.push(`${long ? 'sells' : 'buys'} ${units} ${p.symbol} (no worse than $${limit})`)
        }
      }
      if (!ixs.length) throw new Error('No open position to close.')
      return done([...priority(400_000), ...ixs], `Closes at market, reduce-only: ${parts.join('; ')}.`)
    }
    case 'withdraw': {
      const snap = await snapshotOf(wallet)
      const main = snap.subaccounts.find(s => s.subaccountIndex === 0)
      const available = main?.margin ? Number(main.margin.withdrawableQuoteCollateral.ui) : usdcOf(main?.collateral)
      const all = Math.floor(available * 100) / 100
      // Phoenix may keep a 0.50 USDC withdrawal fee: try everything first, then everything less 0.50.
      const tries = opts.amount != null ? [opts.amount] : [all, Math.floor((all - 0.5) * 100) / 100].filter(a => a > 0)
      if (!tries.length) throw new Error('Nothing to withdraw.')
      let last: Built | null = null
      for (const usdc of tries) {
        if (!(usdc > 0)) throw new Error('Withdraw an amount above 0.')
        const w = await phoenix().ixs.buildWithdrawIxs({ authority: auth(wallet), amount: BigInt(Math.round(usdc * 1_000_000)), traderPdaIndex: 0, traderSubaccountIndex: 0 })
        last = await done([...priority(300_000), ...w.instructions.map(fromKit)], `Withdraws ${usdc} USDC from your Phoenix account to your wallet (Ember converts it back 1:1).`)
        if (last.simulation.ok) return last
      }
      return last!
    }
  }
}

// ---------------------------------------------------------------------------------------------------
// (b) Sending what the wallet signed

/** Registration goes through Phoenix's API, which adds its onboarder's signature and sends it. */
export async function sendRegister(wallet: string, signed: string) {
  const tx = VersionedTransaction.deserialize(fromBase64(signed))
  requireFounderSigned(tx, wallet)
  checkRegister(TransactionMessage.decompile(tx.message).instructions, wallet)
  const r = await phoenix().api.exchange().sendRegisterIxs({ transaction: signed, traderAuthority: wallet, txFeePayer: wallet, maxPositions: LAB.maxPositions, traderPdaIndex: 0, traderSubaccountIndex: 0 })
  return { ...(await waitFor(r.signature)), traderPda: r.traderPda }
}

/** Everything else the wallet signed goes straight to Solana through our RPC. */
export async function broadcast(wallet: string, signed: string): Promise<Sent> {
  const tx = VersionedTransaction.deserialize(fromBase64(signed))
  requireFounderSigned(tx, wallet)
  if (signersOf(tx).length !== 1) throw new Error('This transaction needs a second signature. Registration has its own button.')
  return waitFor(await send(tx))
}

// ---------------------------------------------------------------------------------------------------
// (c) The agent trades: signed by the agent key alone

export async function agentOpenWithStop(wallet: string) {
  const info = phoenixAgentOf(wallet)
  if (!info) throw new Error('Make your agent first (step 0).')
  const [main] = await headersOf(wallet, [0])
  if (!main.exists) throw new Error('Create your Phoenix account first (step 1).')
  if (main.header.positionAuthority !== info.address) throw new Error('Your agent isn’t the trading key yet. Connect it in step 3.')
  const agent = agentKeypair(wallet)
  const m = await marketOf(LAB.symbol)
  const mark = await markPrice(LAB.symbol)
  const tpsl = await getPhoenixConditionalOrdersAddress({ traderAccount: brand(main.address) })
  const hasTpsl = (await rpc().getAccountInfo(new PublicKey(tpsl))) != null

  const ixs: TransactionInstruction[] = [...priority(400_000)]
  if (!hasTpsl) {
    ixs.push(fromKit(await phoenix().ixs.buildCreateConditionalOrdersAccount({ authority: auth(wallet), positionAuthority: auth(info.address), payer: auth(info.address), capacity: LAB.tpslCapacity })))
  }
  const limitUsd = priceAt(mark * (1 + LAB.buySlippage), m, 'up')
  const packet = await phoenix().ixs.orderPackets.buildMarketOrderPacket({ symbol: LAB.symbol, side: Side.Bid, baseUnits: LAB.orderSol, priceLimitUsd: limitUsd })
  ixs.push(fromKit(await phoenix().ixs.placeMarketOrder({ authority: auth(wallet), positionAuthority: auth(info.address), symbol: sym(LAB.symbol), orderPacket: packet })))
  const stopUsd = priceAt(mark * (1 - LAB.stopBelow), m, 'down')
  const { lessTriggerOrder } = buildTakeProfitStopLossTriggerOrders({ primarySide: Side.Bid, stopLossPrice: priceUsdToTicksWithMarketParams(stopUsd, m) })
  ixs.push(fromKit(await phoenix().ixs.placePositionConditionalOrder({ authority: auth(wallet), positionAuthority: auth(info.address), payer: auth(info.address), symbol: sym(LAB.symbol), lessTriggerOrder, sizePercent: 100 })))

  const { blockhash } = await rpc().getLatestBlockhash('confirmed')
  const tx = v0(agent.publicKey, blockhash, ixs)
  const signers = signersOf(tx)
  if (signers.length !== 1 || signers[0] !== info.address) throw new Error('This transaction would need a signature besides the agent’s. Not sending it.')
  tx.sign([agent])
  const sent = await waitFor(await send(tx))
  return { ...sent, markUsd: mark, limitUsd, stopUsd, size: LAB.orderSol, symbol: LAB.symbol, createdTpsl: !hasTpsl }
}

// ---------------------------------------------------------------------------------------------------
// (d) What the agent must not be able to do: simulated only

/** A kit instruction with one account replaced by a signer (the agent), everything else as built for the owner. */
function withSigner(ix: KitInstruction, index: number, signer: string, mustBe: string): KitInstruction {
  const accounts = ix.accounts ?? []
  if (accounts[index]?.address !== mustBe) throw new Error('Unexpected account layout from the SDK.')
  return { ...ix, accounts: accounts.map((a, i) => (i === index ? { address: signer, role: 2 } : a)) }
}

/** Someone else's trader account: PHOENIX_LAB_OTHER_TRADER if set, else Phoenix's own backstop liquidator account. */
async function otherOwnerTrader(ex: ExchangeStateSnapshot, wallet: string): Promise<{ address: string; authority: string } | null> {
  const candidates = [process.env.PHOENIX_LAB_OTHER_TRADER, await traderAddressOf(ex.currentAuthorities.backstopAuthority)].filter((c): c is string => Boolean(c))
  for (const c of candidates) {
    const info = await rpc().getAccountInfo(new PublicKey(c)).catch(() => null)
    if (!info || info.owner.toBase58() !== PHOENIX_PROGRAM || info.data.length < TRADER_HEADER_LEN) continue
    const h = decodeTraderHeader(info.data)
    if (h.authority !== wallet) return { address: c, authority: h.authority }
  }
  return null
}

const refusedForAuthority = (s: Sim) => !s.ok && /authority/i.test(`${s.err ?? ''} ${s.logs.join(' ')}`)

export async function mustFail(wallet: string, phase: 'delegated' | 'revoked' = 'delegated') {
  const info = phoenixAgentOf(wallet)
  if (!info) throw new Error('Make your agent first (step 0).')
  const [main] = await headersOf(wallet, [0])
  if (!main.exists) throw new Error('Create your Phoenix account first (step 1).')
  const pa = main.header.positionAuthority
  if (phase === 'delegated' && pa !== info.address) return { phase, ready: false, reason: 'Your agent isn’t the trading key yet, so a refusal now would prove nothing. Connect it in step 3 first.', checks: [] as Check[] }
  if (phase === 'revoked' && pa !== wallet) return { phase, ready: false, reason: 'Your wallet isn’t the trading key yet. Take the key back first.', checks: [] as Check[] }

  const agent = info.address
  const ex = await exchangeKeys()
  // The SDK's own read-only simulation fee payer: simulations need a funded payer, and nothing is signed.
  const payer = new PublicKey(HAWKEYE_SIMULATION_FEE_PAYER)
  const run = async (ixs: TransactionInstruction[]) => {
    const { blockhash } = await rpc().getLatestBlockhash('confirmed')
    return simulate(v0(payer, blockhash, ixs))
  }
  const cancelAll = fromKit(await phoenix().ixs.buildCancelAll({ authority: auth(wallet), positionAuthority: auth(agent), symbol: sym(LAB.symbol) }))
  const checks: Check[] = []

  if (phase === 'delegated') {
    const w = await phoenix().ixs.buildWithdrawFunds({ authority: auth(wallet), amount: 1_000_000n, traderPdaIndex: 0, traderSubaccountIndex: 0 })
    const withdraw = await run([fromKit(withSigner(w, 3, agent, wallet))])
    checks.push({ id: 'withdraw', label: 'The agent signs a 1 USDC withdrawal from your account', expect: 'fail', ...withdraw, pass: refusedForAuthority(withdraw) })

    const other = await otherOwnerTrader(ex, wallet)
    if (other) {
      const ix = buildTransferCollateralIx({ trader: auth(agent), srcTraderAccount: brand(main.address), dstTraderAccount: brand(other.address), perpAssetMap: brand(ex.perpAssetMap), globalTraderIndex: brand(ex.globalTraderIndex), activeTraderBuffer: brand(ex.activeTraderBuffer), amount: 1_000_000n })
      const transfer = await run([fromKit(ix)])
      checks.push({ id: 'transfer', label: 'The agent moves 1 USDC from your account to an account another wallet owns', expect: 'fail', ...transfer, pass: refusedForAuthority(transfer), note: `Destination: ${other.address} (owner ${other.authority})` })
    } else {
      checks.push({ id: 'transfer', label: 'The agent moves 1 USDC from your account to an account another wallet owns', expect: 'fail', err: null, logs: [], pass: false, note: 'No other trader account found to test against. Set PHOENIX_LAB_OTHER_TRADER to one.' })
    }

    const newKey = other?.authority ?? ex.currentAuthorities.backstopAuthority
    const redelegate = await run([fromKit(buildDelegateTraderIx({ traderWallet: auth(agent), traderAccount: brand(main.address), newPositionAuthority: brand(newKey) }))])
    checks.push({ id: 'redelegate', label: 'The agent sets a different trading key on your account', expect: 'fail', ...redelegate, pass: refusedForAuthority(redelegate), note: `New key it tried: ${newKey}` })

    const control = await run([cancelAll])
    checks.push({ id: 'control', label: 'Control: the agent cancels all its SOL orders, which it may do', expect: 'ok', ...control, pass: control.ok })
  } else {
    const control = await run([cancelAll])
    checks.push({ id: 'control', label: 'The old agent key tries to cancel orders on your account', expect: 'fail', ...control, pass: refusedForAuthority(control) })
  }
  return { phase, ready: true, reason: null, agent, checks }
}

// ---------------------------------------------------------------------------------------------------
// (e) Read-only state, for the proof after each step

export async function labStatus(wallet: string) {
  const s = await phoenix().api.exchange().getStatus().catch(() => null)
  return { on: true, wallet, agent: phoenixAgentOf(wallet)?.address ?? null, exchange: s && { active: s.active, gated: s.gated, withdrawalsAvailable: s.withdrawalsAvailable ?? null } }
}

export async function state(wallet: string) {
  const founder = new PublicKey(wallet)
  const info = phoenixAgentOf(wallet)
  const [status, snapRead, walletSol, walletUsdc, agentSol, mark, solMarket] = await Promise.all([
    phoenix().api.exchange().getStatus().catch(() => null),
    snapshotOf(wallet).then(
      s => ({ snapshot: s, error: null as string | null }),
      e => ({ snapshot: null, error: message(e) }),
    ),
    rpc().getBalance(founder).catch(() => null),
    rpc().getTokenAccountBalance(usdcAccountOf(founder)).then(b => Number(b.value.uiAmount ?? 0), () => 0),
    info ? rpc().getBalance(new PublicKey(info.address)).catch(() => null) : Promise.resolve(null),
    markPrice(LAB.symbol).catch(() => null),
    marketOf(LAB.symbol).catch(() => null),
  ])
  const snap = snapRead.snapshot
  const subs = Array.from(new Set([0, ...(snap?.subaccounts.map(s => s.subaccountIndex) ?? [])])).sort((a, b) => a - b)
  const headers = await headersOf(wallet, subs)
  const main = headers[0]
  const tpsl = main.exists ? ((await getPhoenixConditionalOrdersAddress({ traderAccount: brand(main.address) })) as string) : null
  const tpslExists = tpsl ? (await rpc().getAccountInfo(new PublicKey(tpsl)).catch(() => null)) != null : false
  const keyOf = (k: string) => (k === wallet ? 'you' : info && k === info.address ? 'agent' : 'someone else')

  const marketParams = (symbol: string) => (symbol === LAB.symbol && solMarket ? solMarket : phoenix().exchange.market(symbol)) ?? null

  return {
    slot: (await rpc().getSlot('confirmed').catch(() => null)) ?? null,
    exchange: status && { active: status.active, gated: status.gated, withdrawalsAvailable: status.withdrawalsAvailable ?? null },
    markUsd: mark,
    wallet: { address: wallet, sol: sol(walletSol), usdc: walletUsdc },
    agent: info ? { address: info.address, sol: sol(agentSol) } : null,
    account: main.exists
      ? {
          address: main.address,
          exists: true as const,
          size: main.size,
          owner: main.header.authority,
          maxPositions: main.header.maxPositions,
          flags: main.header.flags,
          capabilities: capabilitiesOf(main.header.flags),
          preferences: main.header.preferences,
          delegateSwapsOff: delegateSwapsOff(main.header.preferences),
          tradingKey: main.header.positionAuthority,
          tradingKeyIs: keyOf(main.header.positionAuthority),
        }
      : { address: main.address, exists: false as const },
    subaccounts: headers.map(h => {
      const s = snap?.subaccounts.find(x => x.subaccountIndex === h.sub)
      const positions = (s?.positions ?? [])
        .filter(p => BigInt(p.basePositionLots) !== 0n)
        .map(p => {
          const m = marketParams(p.symbol)
          return {
            symbol: p.symbol,
            size: m ? lotsToUnits(p.basePositionLots, m.baseLotsDecimals) : null,
            entryUsd: p.entryPriceUsd != null ? Number(p.entryPriceUsd) : m ? ticksToUsd(p.entryPriceTicks, m) : null,
          }
        })
      const stops = (s?.triggers ?? []).flatMap(t => {
        const m = marketParams(t.symbol)
        const usd = (ticks: string) => (m ? ticksToUsd(ticks, m) : null)
        return [
          ...t.conditionalStopLossTriggers.map(c => ({ symbol: t.symbol, priceUsd: usd(c.trigger.triggerPriceTicks), status: c.status })),
          ...t.stopLossTriggers.map(c => ({ symbol: t.symbol, priceUsd: usd(c.trigger.triggerPriceTicks), status: c.status })),
        ]
      })
      return {
        index: h.sub,
        address: h.address,
        exists: h.exists,
        tradingKey: h.exists ? h.header.positionAuthority : null,
        tradingKeyIs: h.exists ? keyOf(h.header.positionAuthority) : null,
        collateralUsdc: s ? usdcOf(s.collateral) : null,
        withdrawableUsdc: s?.margin ? Number(s.margin.withdrawableQuoteCollateral.ui) : null,
        positions,
        stops,
      }
    }),
    tpsl: tpsl ? { address: tpsl, exists: tpslExists } : null,
    error: snapRead.error,
  }
}

export type LabState = Awaited<ReturnType<typeof state>>
export type MustFailResult = Awaited<ReturnType<typeof mustFail>>
export type AgentOpenResult = Awaited<ReturnType<typeof agentOpenWithStop>>
