// web-push 4 is an ES module with no types of its own: just what lib/push/send.ts uses.
declare module 'web-push' {
  export type PushSubscription = { endpoint: string; keys: { p256dh: string; auth: string } }
  export type VapidDetails = { subject: string; publicKey: string; privateKey: string }
  export type RequestOptions = {
    vapidDetails?: VapidDetails | null
    TTL?: number
    urgency?: 'very-low' | 'low' | 'normal' | 'high'
    topic?: string
    timeout?: number
    headers?: Record<string, string>
  }
  export type SendResult = { statusCode: number; body: string; headers: Record<string, string | string[] | undefined> }
  export function sendNotification(subscription: PushSubscription, payload?: string | Buffer | null, options?: RequestOptions): Promise<SendResult>
  export class WebPushError extends Error {
    statusCode: number
    headers: Record<string, string | string[] | undefined>
    body: string
    endpoint: string
  }
}
