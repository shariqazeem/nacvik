import { PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js'

/**
 * The deposit into Pacifica, built in the browser and signed by your own wallet: USDC moves from your
 * wallet's USDC account into Pacifica's vault and is credited to your Pacifica account. The instruction
 * and accounts follow Pacifica's published SDK (rest/deposit.py). Minimum deposit: 10 USDC.
 */

export const PACIFICA_PROGRAM = new PublicKey('PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH')
const CENTRAL_STATE = new PublicKey('9Gdmhq4Gv1LnNMp7aiS1HSVd7pNnXNMsbuXALCQRmGjY')
const PACIFICA_VAULT = new PublicKey('72R843XwZxqWhsJceARQQTTbYtWy6Zw9et2YV4FpRHTa')
export const USDC_MINT = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
/** sha256("global:deposit")[0..8]: the Anchor tag of the deposit instruction. */
const DEPOSIT_TAG = [242, 35, 198, 137, 82, 225, 242, 182]
export { MIN_DEPOSIT } from './limits'

export const usdcAccountOf = (owner: PublicKey) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), USDC_MINT.toBuffer()], ATA_PROGRAM)[0]

export function depositInstruction(owner: PublicKey, usdc: number): TransactionInstruction {
  const units = BigInt(Math.round(usdc * 1_000_000))
  const data = new Uint8Array(16)
  data.set(DEPOSIT_TAG, 0)
  new DataView(data.buffer).setBigUint64(8, units, true)
  const [eventAuthority] = PublicKey.findProgramAddressSync([new TextEncoder().encode('__event_authority')], PACIFICA_PROGRAM)
  return new TransactionInstruction({
    programId: PACIFICA_PROGRAM,
    keys: [
      { pubkey: owner, isSigner: true, isWritable: true },
      { pubkey: usdcAccountOf(owner), isSigner: false, isWritable: true },
      { pubkey: CENTRAL_STATE, isSigner: false, isWritable: true },
      { pubkey: PACIFICA_VAULT, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
      { pubkey: ATA_PROGRAM, isSigner: false, isWritable: false },
      { pubkey: USDC_MINT, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: eventAuthority, isSigner: false, isWritable: false },
      { pubkey: PACIFICA_PROGRAM, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(data),
  })
}

export const depositTransaction = (owner: PublicKey, usdc: number) => new Transaction().add(depositInstruction(owner, usdc))
