import net from 'node:net'

/** How long one address of a host may take before the next one is tried, in ms. Node's own is 250. */
export const PATIENCE = 2_500

/**
 * Node gives each address of a host a quarter of a second, by a clock that runs on while the process is busy. So one that has
 * just asked for a connection and then works for longer than that (a strategy over 30 days of prices) drops a connection
 * that already stood, before anyone looked. Most hosts here have one address that answers: then the request fails with
 * nothing sent, and Claude hasn't said yes or no. Called once, as the server and the engine start.
 */
export const bePatient = () => net.setDefaultAutoSelectFamilyAttemptTimeout(PATIENCE)
