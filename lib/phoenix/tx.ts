import { PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js'

/**
 * Pure helpers for the Phoenix lab: turn the Rise SDK's @solana/kit instructions (and Phoenix API
 * instructions) into web3.js v1 instructions, compile v0 transactions a browser wallet can sign, and
 * read a Phoenix trader account's header. No network and no keys; tests/phoenix-lab.test.ts covers it.
 */

export const PHOENIX_PROGRAM = 'EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih'

/** An instruction as @solana/kit, and so the Rise SDK, builds it. Account roles: bit 1 signs, bit 0 writes. */
export type KitInstruction = {
  readonly programAddress: string
  readonly accounts?: readonly { readonly address: string; readonly role: number }[]
  readonly data?: ArrayLike<number>
}

/** An instruction as Phoenix's API returns it (POST /v1/exchange/build-register-ixs). */
export type ApiInstruction = {
  programId: string
  keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[]
  data: number[]
}

const SIGNER_BIT = 2
const WRITABLE_BIT = 1

export function fromKit(ix: KitInstruction): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(ix.programAddress),
    keys: (ix.accounts ?? []).map(a => ({ pubkey: new PublicKey(a.address), isSigner: (a.role & SIGNER_BIT) !== 0, isWritable: (a.role & WRITABLE_BIT) !== 0 })),
    data: Buffer.from(Uint8Array.from(ix.data ?? [])),
  })
}

export function fromApi(ix: ApiInstruction): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.keys.map(k => ({ pubkey: new PublicKey(k.pubkey), isSigner: k.isSigner, isWritable: k.isWritable })),
    data: Buffer.from(Uint8Array.from(ix.data)),
  })
}

/** An unsigned v0 transaction; `payer` pays the fee and signs first. */
export const v0 = (payer: PublicKey, blockhash: string, instructions: TransactionInstruction[]) =>
  new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message())

export const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')
export const fromBase64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'))

/** The keys that must sign, fee payer first. */
export const signersOf = (tx: VersionedTransaction) => tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map(k => k.toBase58())
export const feePayerOf = (tx: VersionedTransaction) => tx.message.staticAccountKeys[0]?.toBase58() ?? ''
export const isSignedAt = (tx: VersionedTransaction, index: number) => Boolean(tx.signatures[index]?.some(b => b !== 0))

/** RegisterTrader and SetTraderCapabilitiesDelegated (the SDK's OnboardTraderDelegated): Phoenix's discriminators. */
export const REGISTER_TRADER_TAG = [75, 243, 224, 167, 1, 5, 51, 32]
export const ONBOARD_TRADER_TAG = [207, 170, 17, 21, 53, 35, 88, 151]
const sameTag = (data: Uint8Array, tag: number[]) => tag.every((b, i) => data[i] === b)

/**
 * Checked before the wallet signs Phoenix's registration, and again before it's submitted: only
 * Phoenix's RegisterTrader, signed by the wallet alone as payer, and Phoenix's onboarding instruction,
 * which the wallet doesn't sign. Anything else (a transfer, another program) is refused.
 */
export function checkRegister(ixs: TransactionInstruction[], wallet: string): void {
  if (!ixs.length) throw new Error('Phoenix returned no registration instructions.')
  for (const ix of ixs) {
    if (ix.programId.toBase58() !== PHOENIX_PROGRAM) throw new Error(`Phoenix’s registration included an instruction for another program (${ix.programId.toBase58()}). Not signing it.`)
    const signers = new Set(ix.keys.filter(k => k.isSigner).map(k => k.pubkey.toBase58()))
    if (sameTag(ix.data, REGISTER_TRADER_TAG)) {
      if (signers.size !== 1 || !signers.has(wallet)) throw new Error('RegisterTrader should be signed by your wallet only, as the payer.')
    } else if (sameTag(ix.data, ONBOARD_TRADER_TAG)) {
      if (signers.has(wallet)) throw new Error('Phoenix’s onboarding instruction shouldn’t need your signature.')
    } else {
      throw new Error('Phoenix’s registration included an unexpected instruction. Not signing it.')
    }
  }
}

/**
 * The fixed header of a Phoenix trader account (224 bytes; layout from the Rise SDK's TraderHeader,
 * checked against live mainnet accounts). The position authority is not in Phoenix's API, so it's
 * read from here.
 */
export const TRADER_HEADER_LEN = 224
export type TraderHeader = {
  authority: string
  collateralLots: bigint
  flags: number
  maxPositions: number
  preferences: number
  positionAuthority: string
  pdaIndex: number
  subaccountIndex: number
}

export function decodeTraderHeader(data: Uint8Array): TraderHeader {
  if (data.length < TRADER_HEADER_LEN) throw new Error('Not a Phoenix trader account.')
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const key = (at: number) => new PublicKey(data.subarray(at, at + 32)).toBase58()
  return {
    authority: key(56),
    collateralLots: dv.getBigInt64(88, true),
    flags: dv.getUint32(96, true),
    maxPositions: dv.getUint32(112, true),
    preferences: dv.getUint32(116, true),
    positionAuthority: key(120),
    pdaIndex: data[154],
    subaccountIndex: data[155],
  }
}

/** Trader capability flags: bit 0 is "hot" (in the active-trader index); bits 1–5 are what onboarding switches on (62 = all on). */
export function capabilitiesOf(flags: number) {
  return {
    hot: (flags & 1) !== 0,
    placeLimit: (flags & 2) !== 0,
    placeMarket: (flags & 4) !== 0,
    riskIncrease: (flags & 8) !== 0,
    deposit: (flags & 16) !== 0,
    withdraw: (flags & 32) !== 0,
    /** Market orders, deposits and withdrawals: what Phoenix calls ready. */
    ready: (flags & 52) === 52,
  }
}

/** Trader preference bit 1: swaps signed by the position authority are off. Bit 0: collateral sweep is off. */
export const delegateSwapsOff = (preferences: number) => (preferences & 2) !== 0

/** A Phoenix price in ticks, in USD: one tick is tickSize quote lots (1e-6 USDC) per base lot (10^-baseLotsDecimals). */
export const ticksToUsd = (ticks: bigint | number | string, m: { tickSize: number; baseLotsDecimals: number }) => (Number(ticks) * m.tickSize * 10 ** m.baseLotsDecimals) / 1e6

export const lotsToUnits = (lots: bigint | number | string, baseLotsDecimals: number) => Number(lots) / 10 ** baseLotsDecimals

/** A simulation's useful lines: Phoenix's own logs and the failure, without the runtime's invoke and compute-unit lines. */
export function shortLogs(logs: readonly string[] | null | undefined, n = 6): string[] {
  const keep = (logs ?? []).filter(l => !/ invoke \[\d+\]$/.test(l) && !/ success$/.test(l) && !/ consumed \d+ of \d+ compute units$/.test(l))
  return keep.slice(-n)
}

/** The program's own failure message when there is one ("Incorrect authority provided"), else the raw error. */
export function errorText(err: unknown, logs: readonly string[] | null | undefined): string {
  const failed = [...(logs ?? [])].reverse().find(l => l.includes(' failed: '))
  if (failed) return failed.slice(failed.indexOf(' failed: ') + ' failed: '.length)
  return typeof err === 'string' ? err : JSON.stringify(err)
}
