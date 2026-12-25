import assert from 'node:assert/strict'
import { once } from 'node:events'
import net, { type AddressInfo, type LookupFunction } from 'node:net'
import { test } from 'node:test'
import { bePatient, PATIENCE } from '../lib/patient'

/** A host with two addresses, of which only the first one answers. */
const two: LookupFunction = (_host, _o, done) => void setImmediate(done, null, [{ address: '127.0.0.1', family: 4 }, { address: '::1', family: 6 }])

/** Asks for a connection, and is then busy for `ms` before it can look whether it stands. */
function ask(port: number, ms: number): Promise<string> {
  return new Promise(ok => {
    const s = net.connect({ host: 'two.addresses', port, lookup: two })
    s.once('connectionAttempt', () => process.nextTick(() => {
      for (const from = Date.now(); Date.now() - from < ms; );
    }))
    s.once('connect', () => (s.destroy(), ok('there')))
    s.once('error', (e: NodeJS.ErrnoException) => ok(e.code ?? e.name))
  })
}

test('a busy process keeps the connection it has just asked for', async () => {
  const host = net.createServer(s => s.end()).listen(0, '127.0.0.1')
  await once(host, 'listening')
  const { port } = host.address() as AddressInfo
  const own = net.getDefaultAutoSelectFamilyAttemptTimeout()
  try {
    net.setDefaultAutoSelectFamilyAttemptTimeout(250) // Node's own
    assert.equal(await ask(port, 0), 'there')
    assert.notEqual(await ask(port, 400), 'there')
    bePatient()
    assert.equal(net.getDefaultAutoSelectFamilyAttemptTimeout(), PATIENCE)
    assert.equal(await ask(port, 400), 'there')
  } finally {
    net.setDefaultAutoSelectFamilyAttemptTimeout(own)
    host.close()
  }
})
