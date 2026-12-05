/**
 * Nacvik's fee, through Pacifica's builder program. Each order carries Nacvik's builder code, and Pacifica adds
 * the builder fee to the order's own fee and pays it to Nacvik's builder account. Pure on purpose (config,
 * words and arithmetic only), so the server, the screens and the tests share it.
 *
 * - Each account approves the code once, with its own wallet's signature, for exactly the rate shown. A
 *   different rate would need a new approval: the most it may charge is what the wallet signed.
 * - Until the code and its rate are set (PACIFICA_BUILDER_CODE, PACIFICA_BUILDER_FEE as a fraction of the
 *   order's size, e.g. 0.0003 for 0.03%), Nacvik charges nothing and none of this runs.
 * - The fee never stands between you and a trade: an order Pacifica refuses because of the code is sent
 *   again without it, and the approval is asked for again.
 */

export type Builder = { code: string; rate: string; fee: number }

/** The most the fee may be, as a fraction of the order's size (0.1%): past this, the setting is a typo. */
export const MAX_BUILDER_FEE = 0.001

/** The builder code and its rate from the settings, or null (no fee) when either is missing or malformed. */
export function builderFrom(env: { code?: string | null; fee?: string | null }): Builder | null {
  const code = (env.code ?? '').trim()
  let rate = (env.fee ?? '').trim()
  if (!/^[A-Za-z0-9]{3,16}$/.test(code) || !/^0?\.\d{1,8}$/.test(rate)) return null
  if (rate.startsWith('.')) rate = `0${rate}`
  const fee = Number(rate)
  if (!(fee > 0 && fee <= MAX_BUILDER_FEE)) return null
  return { code, rate, fee }
}

/** Nacvik's builder code and rate on this server; null while it charges nothing. */
export const BUILDER: Builder | null = builderFrom({ code: process.env.PACIFICA_BUILDER_CODE, fee: process.env.PACIFICA_BUILDER_FEE })

/** What the wallet signs to approve it: the code, and the most it may charge (exactly the rate shown). */
export const approveData = (b: Builder) => ({ builder_code: b.code, max_fee_rate: b.rate })

/** An approval as kept on the account, so a new code or rate asks again. */
export const approvalKey = (b: Builder) => `${b.code}:${b.rate}`

/** The fee in words: "0.03%". */
export const feeWords = (fee: number) => `${+(fee * 100).toFixed(4)}%`

/** One order's fee rate: Pacifica's taker fee, and Nacvik's when the account approved it. */
export const feeWith = (takerFee: number, b: Pick<Builder, 'fee'> | null) => takerFee + (b ? b.fee : 0)

/** Pacifica refused an order because of the code: not approved here, or approved below its rate. */
export const builderRefused = (status: number | undefined, reason: string) => status === 403 || /builder/i.test(reason)
