import crypto from 'node:crypto'

/** A browser that asked for something without a wallet: a random name, kept only beside its notifications (lib/push/notify.ts). */
export const HERE = 'here_'
export const newHere = () => `${HERE}${crypto.randomBytes(16).toString('base64url')}`
export const isHere = (owner: string | null | undefined): owner is string => Boolean(owner?.startsWith(HERE))
