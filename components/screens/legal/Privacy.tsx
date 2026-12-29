import { Go } from '@/components/ui/kit'
import { Doc, Part, Who } from './Doc'

const CONTENTS = [
  { id: 'wallet', words: 'Signing in' },
  { id: 'learning', words: 'What your agent learns from' },
  { id: 'read', words: 'Reading an address' },
  { id: 'words', words: 'Typing a strategy' },
  { id: 'real', words: 'Real money' },
  { id: 'push', words: 'Notifications' },
  { id: 'ip', words: 'Your IP address' },
  { id: 'others', words: 'Who else sees what' },
  { id: 'public', words: 'Your agent in public' },
  { id: 'backups', words: 'Backups' },
]

/**
 * What the server keeps and who else sees what, only from what the code does: the session cookie (lib/session.ts), the
 * tables, the count of requests (lib/api.ts), the encrypted key (lib/live/keys.ts), what goes to Claude (lib/agent), and
 * the server's own logs and backups.
 */
export function Privacy() {
  return (
    <Doc
      title="Privacy"
      lead="No ads, no trackers, no analytics, and we never ask for your name or email. We keep what your trades and your agent need to work. This page lists all of it, and who else sees any of it."
      contents={CONTENTS}
      other={{ href: '/risks', words: 'Risks' }}
      updated="29 December 2026"
    >
      <Part id="wallet" title="When you sign in with a wallet">
        <p>
          We keep your wallet’s public address. To sign in, your wallet signs a one-time message: no transaction is sent, and we never ask for a private key or a seed phrase. Your browser then gets one cookie, <code>pp_session</code>, signed by our server, and it lasts 30 days.
        </p>
      </Part>

      <Part id="learning" title="What your agent learns from">
        <p>
          Your trading history on Pacifica, read by your wallet’s public address: its fills and orders, which anyone can read on Pacifica. Then everything you do here: your trades and the reasons you gave, your answers in the first lessons Nacvik had, your limits, your agent’s practice trades and work, its proposals and your answers, your corrections, the strategy Claude wrote from your trades, and one you gave it, with the words you typed.
        </p>
      </Part>

      <Part id="read" title="Reading an address">
        <p>
          <Go className="link" href="/read">Read any trader</Go> works without signing in. Our server asks Pacifica for the address’s public history (its fills, the orders around them, its equity and its leverage settings) and works out the read in memory. Nothing about the address is written to our database. The read is held in our server’s memory for 30 minutes under a one-way hash of the address, so asking again costs nothing, and then it’s gone. The address goes in the request’s body, not its URL, so no log keeps it. If a trader turned on privacy mode on Pacifica, Nacvik doesn’t read their address.
        </p>
      </Part>

      <Part id="words" title="Typing a strategy without a wallet">
        <p>
          <Go className="link" href="/agent/words">Your own words</Go> work without signing in too. Our server sends what you typed to Claude, with the candle size of your chart and how far your clock is from UTC. Claude writes it as rules, and we test those on past prices. None of it is written to our database. It’s held in our server’s memory for a day, so the same words needn’t be read twice, and then it’s gone. A wallet address in it is taken out before Claude reads it. Connect a wallet within half an hour and it becomes your agent’s draft.
        </p>
      </Part>

      <Part id="real" title="Real money">
        <p>
          We keep when you made the declaration, your deposits and withdrawals with their Solana transactions, the orders you and your agent placed with their stops and fills, when you approved Nacvik’s fee, and your trading key, encrypted with AES-256-GCM. Taking the key back deletes it; we keep a note of when it was made and when you took it back.
        </p>
      </Part>

      <Part id="push" title="Notifications">
        <p>If you turn them on, we keep your browser’s push address, so we can tell you when your agent asks, fills or stops, and when price gets to a line, or an indicator gives a signal, that you asked about. Your browser’s push service delivers them, encrypted for your browser. Turning them off deletes the address, and so does signing out.</p>
        <p>Alerts work without a wallet too. We then keep them and your browser’s push address under a random name, and delete the address a day after your last alert is over.</p>
      </Part>

      <Part id="ip" title="Your IP address">
        <p>Our server counts requests from each IP address so one connection can’t flood it. The count lives in memory for an hour and is never written to our database. Our web server’s access logs keep IP addresses for 14 days.</p>
      </Part>

      <Part id="others" title="Who else sees what">
        <Who
          list={[
            { name: 'Claude, by Anthropic', words: 'Your trading record, your answers to your agent, a strategy you type for it, your questions to it, and, when it looks at a trade for your money, what’s in your account, so it can decide and reply. Never your wallet address. We don’t store your questions.' },
            { name: 'Pacifica', words: 'The orders placed on your Pacifica account, sent by our server, and your approval of Nacvik’s fee if you give it.' },
            { name: 'Solana', words: 'Deposits, withdrawals and your Pacifica account are on the chain, where anyone can see them.' },
            { name: 'Push services', words: 'Your notifications and alerts, encrypted, if you turn them on.' },
            { name: 'CoinGecko', words: 'Nothing about you. Our server fetches its prices.' },
          ]}
        />
        <p>We don’t sell your data or share it with anyone else.</p>
      </Part>

      <Part id="public" title="Your agent in public">
        <p>
          Your agent’s page, <code>/r/your-name</code>, exists only if you make it, and it’s gone when you switch it off. It shows its rules, and the trades you and it made here with their sizes and results. It never shows your balance. Your wallet shows on it only if you choose, and your deposits with it, because each one’s transaction names your wallet on Solscan.
        </p>
      </Part>

      <Part id="backups" title="Backups">
        <p>Each night the database is copied on the same server, and each copy is kept for 14 days.</p>
      </Part>
    </Doc>
  )
}
