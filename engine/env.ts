import fs from 'node:fs'
import path from 'node:path'

/**
 * The engine runs outside Next, which loads .env.local for the web app, so it reads the same file itself
 * (anything already set in the environment wins). Imported first, before anything reads a secret.
 */
const file = path.join(process.cwd(), '.env.local')
if (fs.existsSync(file)) {
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && process.env[m[1]] == null) process.env[m[1]] = m[2]
  }
}
