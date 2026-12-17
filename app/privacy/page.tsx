import type { Metadata } from 'next'
import Link from 'next/link'
import { DocPage, P, Section, Who } from '@/components/nacvik/Doc'

const description = 'What Nacvik keeps about you, who else sees it, and for how long. No ads, no trackers, no email.'

export const metadata: Metadata = {
  title: 'What Nacvik keeps',
  description,
  openGraph: { title: 'What Nacvik keeps · Nacvik', description },
  alternates: { canonical: '/privacy' },
}

const TOC = [
  { id: 'wallet', title: 'When you sign in' },
  { id: 'learning', title: 'What your agent learns from' },
  { id: 'read', title: 'Reading an address' },
  { id: 'real', title: 'Real money' },
  { id: 'push', title: 'Notifications' },
  { id: 'ip', title: 'Your IP address' },
  { id: 'others', title: 'Who else sees what' },
  { id: 'public', title: 'Your agent in public' },
  { id: 'backups', title: 'Backups' },
]

const Code = ({ children }: { children: string }) => (
  <code className="px-1.5 py-0.5 rounded-md text-[0.92em]" style={{ background: 'var(--panel)', color: 'var(--ink)' }}>
    {children}
  </code>
)

/**
 * What the server keeps and who else sees what, only from what the code does: the session cookie
 * (lib/session.ts), the tables, the in-memory rate count (lib/api.ts), the encrypted key (lib/live/keys.ts),
 * what goes to Claude (lib/agent), and the server's own logs and backups.
 */
export default function Page() {
  return (
    <DocPage
      kicker="Your data"
      title="What Nacvik keeps, and who sees it"
      lead="No ads, no trackers, no analytics, and we never ask for your name or email. We keep what your trading and your agent need to work, and this page lists all of it."
      toc={TOC}
      other={{ href: '/risks', label: 'Risks' }}
    >
      <Section id="wallet" title="When you sign in with a wallet">
        <P>
          We keep your wallet’s public address. To sign in, your wallet signs a one-time message: no transaction is sent, and we never ask for a private key or a seed phrase. Your browser then gets one cookie, <Code>pp_session</Code>, signed by our server, and it lasts 30 days.
        </P>
      </Section>

      <Section id="learning" title="What your agent learns from">
        <P>
          Your trading history on Pacifica, read by your wallet’s public address: its fills and orders, which anyone can read on Pacifica. Then everything you do here: your trades and the reasons you gave, your limits, your agent’s practice trades and work, its proposals and your answers, your corrections, and the strategy Claude wrote from your trades.
        </P>
      </Section>

      <Section id="read" title="Reading an address">
        <P>
          <Link href="/read" className="font-semibold underline underline-offset-[3px]" style={{ color: 'var(--ink)' }}>
            Read your trades
          </Link> works without signing in. Our server asks Pacifica for the address’s public history (its fills, the orders around them, its equity and its leverage settings) and works out the read in memory. Nothing about the address is written to our database. The read is held in our server’s memory for 30 minutes under a one-way hash of the address, so asking again costs nothing, and then it’s gone. The address goes in the request’s body, not its URL, so no log keeps it. Claude gets the record’s numbers, never the address. If a trader turned on privacy mode on Pacifica, Nacvik doesn’t read their address.
        </P>
      </Section>

      <Section id="real" title="Real money">
        <P>
          We keep when you made the declaration, your deposits and withdrawals with their Solana transactions, the orders you and your agent placed with their stops and fills, when you approved Nacvik’s fee, and your trading key, encrypted with AES-256-GCM. Taking the key back deletes it; we keep a note of when it was made and when you took it back.
        </P>
      </Section>

      <Section id="push" title="Notifications">
        <P>If you turn them on, we keep your browser’s push address, so we can tell you when your agent asks, fills or stops. Your browser’s push service delivers them, encrypted for your browser. Turning them off deletes the address.</P>
      </Section>

      <Section id="ip" title="Your IP address">
        <P>Our server counts requests from each IP address so one connection can’t flood it. The count lives in memory for an hour and is never written to our database. Our web server’s access logs keep IP addresses for 14 days.</P>
      </Section>

      <Section id="others" title="Who else sees what">
        <Who
          rows={[
            { name: 'Claude, by Anthropic', text: 'Your trading record, your answers to your agent, and your questions to it, so it can decide and reply. Never your wallet address. We don’t store your questions.' },
            { name: 'Pacifica', text: 'The orders placed on your Pacifica account, sent by our server, and your approval of Nacvik’s fee if you give it.' },
            { name: 'Solana', text: 'Deposits, withdrawals and your Pacifica account are on the chain, where anyone can see them.' },
            { name: 'Push services', text: 'Your notifications, encrypted, if you turn them on.' },
            { name: 'Jupiter and wsrv.nl', text: 'Some coin logos load from Jupiter’s image server or through wsrv.nl, an image service. Like any site that serves you an image, they see your IP address.' },
            { name: 'CoinGecko', text: 'Nothing about you. Our server fetches its prices and logos.' },
          ]}
        />
        <P>We don’t sell your data or share it with anyone else.</P>
      </Section>

      <Section id="public" title="Your agent in public">
        <P>
          Your agent’s page, <Code>/r/your-name</Code>, exists only if you make it, and it’s gone when you switch it off. Your wallet shows on it only if you choose. A deposit’s transaction names your wallet on Solscan, so deposits show only with the same choice.
        </P>
      </Section>

      <Section id="backups" title="Backups">
        <P>Each night the database is copied on the same server, and each copy is kept for 14 days.</P>
      </Section>
    </DocPage>
  )
}
