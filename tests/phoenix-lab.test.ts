import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import {
  Side,
  buildCreateConditionalOrdersAccountIx,
  buildDelegateTraderIx,
  buildMarketOrderPacketFromMarketParams,
  buildPlaceMarketOrderIx,
  buildPlacePositionConditionalOrderIx,
  buildTakeProfitStopLossTriggerOrders,
  priceUsdToTicksWithMarketParams,
} from '@ellipsis-labs/rise'
import {
  ONBOARD_TRADER_TAG,
  PHOENIX_PROGRAM,
  REGISTER_TRADER_TAG,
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
  type ApiInstruction,
} from '../lib/phoenix/tx'

// Public keys made from fixed bytes. There are no private keys anywhere in this file, and nothing is sent.
const key = (n: number) => new PublicKey(Uint8Array.from({ length: 32 }, (_, i) => (n * 37 + i * 7) % 256)).toBase58()
const FOUNDER = key(1)
const AGENT = key(2)
const TRADER = key(3)
const TRADER_1 = key(4)
const TRADER_2 = key(5)
const OTHER = key(6)
const ONBOARDER = key(7)
const PERMISSION = key(8)
const TPSL = key(9)
const BLOCKHASH = key(10)
const [LOG, GLOBAL, PAM, GTI, ATB, BOOK, SPLINE] = [11, 12, 13, 14, 15, 16, 17].map(key)
const SOL = { tickSize: 100, baseLotsDecimals: 2 }
const as = (s: unknown) => s as never

const roundTrip = (tx: VersionedTransaction) => VersionedTransaction.deserialize(fromBase64(toBase64(tx.serialize())))
const keysOf = (tx: VersionedTransaction) => tx.message.staticAccountKeys.map(k => k.toBase58())
const writable = (tx: VersionedTransaction, k: string) => tx.message.isAccountWritable(keysOf(tx).indexOf(k))

test('kit account roles become web3.js signer and writable flags', () => {
  const ix = fromKit(buildDelegateTraderIx({ traderWallet: as(FOUNDER), traderAccount: as(TRADER), newPositionAuthority: as(AGENT) }))
  const meta = (k: string) => ix.keys.find(m => m.pubkey.toBase58() === k)!
  assert.equal(ix.programId.toBase58(), PHOENIX_PROGRAM)
  assert.deepEqual([meta(FOUNDER).isSigner, meta(FOUNDER).isWritable], [true, false])
  assert.deepEqual([meta(TRADER).isSigner, meta(TRADER).isWritable], [false, true])
  assert.deepEqual([meta(AGENT).isSigner, meta(AGENT).isWritable], [false, false])
  assert.deepEqual([...ix.data], [3, 164, 192, 106, 119, 91, 122, 224])
})

test('DelegateTrader: the founder pays and is the only signer; the agent does not sign', () => {
  const ix = fromKit(buildDelegateTraderIx({ traderWallet: as(FOUNDER), traderAccount: as(TRADER), newPositionAuthority: as(AGENT) }))
  const tx = roundTrip(v0(new PublicKey(FOUNDER), BLOCKHASH, [ix]))
  assert.equal(tx.version, 0)
  assert.equal(feePayerOf(tx), FOUNDER)
  assert.deepEqual(signersOf(tx), [FOUNDER])
  assert.equal(isSignedAt(tx, 0), false)
  assert.ok(keysOf(tx).includes(AGENT))
  assert.equal(writable(tx, TRADER), true)
})

test('revoke: one transaction, one signature, a DelegateTrader back to the founder for every subaccount', () => {
  const ixs = [TRADER, TRADER_1, TRADER_2].map(t => fromKit(buildDelegateTraderIx({ traderWallet: as(FOUNDER), traderAccount: as(t), newPositionAuthority: as(FOUNDER) })))
  const tx = roundTrip(v0(new PublicKey(FOUNDER), BLOCKHASH, ixs))
  assert.deepEqual(signersOf(tx), [FOUNDER])
  assert.equal(tx.message.compiledInstructions.length, 3)
  for (const t of [TRADER, TRADER_1, TRADER_2]) assert.equal(writable(tx, t), true)
})

test('the agent’s trade with its stop is signed by the agent alone; the founder signs nothing', () => {
  const create = buildCreateConditionalOrdersAccountIx({ payer: as(AGENT), traderWallet: as(AGENT), traderAccount: as(TRADER), traderConditionalOrders: as(TPSL), capacity: 8 })
  const packet = buildMarketOrderPacketFromMarketParams({ side: Side.Bid, baseUnits: '0.10', priceLimitUsd: '73.00' }, SOL)
  const open = buildPlaceMarketOrderIx({ trader: as(AGENT), traderAccount: as(TRADER), perpAssetMap: as(PAM), orderbook: as(BOOK), splineCollection: as(SPLINE), activeTraderBuffer: as([ATB]), globalTraderIndex: as([GTI]), orderPacket: packet })
  const { lessTriggerOrder } = buildTakeProfitStopLossTriggerOrders({ primarySide: Side.Bid, stopLossPrice: priceUsdToTicksWithMarketParams('68.62', SOL) })
  const stop = buildPlacePositionConditionalOrderIx({
    payer: as(AGENT),
    traderAccount: as(TRADER),
    perpAssetMap: as(PAM),
    globalTraderIndex: as([GTI]),
    activeTraderBuffer: as([ATB]),
    orderbook: as(BOOK),
    splineCollection: as(SPLINE),
    traderWallet: as(AGENT),
    traderConditionalOrders: as(TPSL),
    assetId: 0,
    greaterTriggerOrder: null,
    lessTriggerOrder,
    sizeBaseLots: null,
    sizePercent: as(100),
  })
  const tx = roundTrip(v0(new PublicKey(AGENT), BLOCKHASH, [create, open, stop].map(fromKit)))
  assert.deepEqual(signersOf(tx), [AGENT])
  assert.equal(keysOf(tx).includes(FOUNDER), false)
  assert.equal(writable(tx, TRADER), true)
  assert.equal(lessTriggerOrder?.triggerPrice, 6862n)
  assert.equal(lessTriggerOrder?.tradeSide, Side.Ask)
})

const registerIxs = (): ApiInstruction[] => {
  const m = (pubkey: string, isSigner = false, isWritable = false) => ({ pubkey, isSigner, isWritable })
  return [
    { programId: PHOENIX_PROGRAM, keys: [m(PHOENIX_PROGRAM), m(LOG), m(GLOBAL), m(FOUNDER, true, true), m(FOUNDER), m(TRADER, false, true), m(SystemProgram.programId.toBase58())], data: [...REGISTER_TRADER_TAG, 32, 0, 0, 0, 2, 0, 0, 0, 0, 0] },
    { programId: PHOENIX_PROGRAM, keys: [m(PHOENIX_PROGRAM), m(LOG), m(GLOBAL), m(ONBOARDER, true), m(PERMISSION, false, true), m(TRADER, false, true), m(GTI, false, true), m(ATB, false, true)], data: [...ONBOARD_TRADER_TAG, 6, 0, 0, 0] },
  ]
}

test('registration: Phoenix’s instructions as returned, the founder pays, Phoenix’s onboarder signs second', () => {
  const ixs = registerIxs().map(fromApi)
  checkRegister(ixs, FOUNDER)
  const tx = roundTrip(v0(new PublicKey(FOUNDER), BLOCKHASH, ixs))
  assert.deepEqual(signersOf(tx), [FOUNDER, ONBOARDER])
  assert.equal(feePayerOf(tx), FOUNDER)
  // The server checks again on what comes back signed.
  checkRegister(TransactionMessage.decompile(tx.message).instructions, FOUNDER)
})

test('registration with anything extra is refused before the wallet sees it', () => {
  const ixs = registerIxs().map(fromApi)
  const drain = SystemProgram.transfer({ fromPubkey: new PublicKey(FOUNDER), toPubkey: new PublicKey(OTHER), lamports: 1_000_000 })
  assert.throws(() => checkRegister([...ixs, drain], FOUNDER), /another program/)
  const sneaky = registerIxs()
  sneaky[1].keys.push({ pubkey: FOUNDER, isSigner: true, isWritable: true })
  assert.throws(() => checkRegister(sneaky.map(fromApi), FOUNDER), /shouldn’t need your signature/)
  const unknown = registerIxs()
  unknown[0].data = [1, 2, 3, 4, 5, 6, 7, 8]
  assert.throws(() => checkRegister(unknown.map(fromApi), FOUNDER), /unexpected instruction/)
  assert.throws(() => checkRegister([], FOUNDER), /no registration/)
})

test('the trader header: owner, trading key, capability flags and the delegate-swaps bit', () => {
  const data = new Uint8Array(5360)
  const dv = new DataView(data.buffer)
  data.set(new PublicKey(FOUNDER).toBytes(), 56)
  dv.setBigInt64(88, 25_000_000n, true)
  dv.setUint32(96, 62, true)
  dv.setUint32(112, 32, true)
  dv.setUint32(116, 2, true)
  data.set(new PublicKey(AGENT).toBytes(), 120)
  data[155] = 1
  const h = decodeTraderHeader(data)
  assert.deepEqual(h, { authority: FOUNDER, collateralLots: 25_000_000n, flags: 62, maxPositions: 32, preferences: 2, positionAuthority: AGENT, pdaIndex: 0, subaccountIndex: 1 })
  assert.equal(capabilitiesOf(h.flags).ready, true)
  assert.equal(capabilitiesOf(h.flags).hot, false)
  assert.equal(capabilitiesOf(63).hot, true)
  assert.equal(capabilitiesOf(0).ready, false)
  assert.equal(delegateSwapsOff(h.preferences), true)
  assert.equal(delegateSwapsOff(0), false)
  assert.throws(() => decodeTraderHeader(new Uint8Array(100)), /Not a Phoenix trader account/)
})

test('ticks and lots in plain units', () => {
  assert.equal(ticksToUsd(7224, SOL), 72.24)
  assert.equal(ticksToUsd('10830', SOL), 108.3)
  assert.equal(lotsToUnits(10, 2), 0.1)
  assert.equal(lotsToUnits('-31874', 2), -318.74)
})

test('simulation results read as the program’s own words', () => {
  const logs = [
    'Program EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih invoke [1]',
    'Program log: Phoenix Eternal: Transfer Collateral',
    'Program log: Position authority can only transfer to accounts under same authority',
    'Program EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih invoke [2]',
    'Program EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih consumed 620 of 193544 compute units',
    'Program EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih success',
    'Program EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih failed: Incorrect authority provided',
  ]
  assert.equal(errorText({ InstructionError: [0, 'IncorrectAuthority'] }, logs), 'Incorrect authority provided')
  assert.deepEqual(shortLogs(logs), [
    'Program log: Phoenix Eternal: Transfer Collateral',
    'Program log: Position authority can only transfer to accounts under same authority',
    'Program EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih failed: Incorrect authority provided',
  ])
  assert.equal(errorText({ InstructionError: [0, 'IncorrectAuthority'] }, []), '{"InstructionError":[0,"IncorrectAuthority"]}')
})
