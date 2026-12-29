/**
 * What a visitor gave us, held in this process for a while and then gone: the privacy page says for how long, so it goes
 * at that time, whether anybody asks again or not. One that was kept anew under the same key has a time of its own.
 */
export function goesAfter<K, V>(kept: Map<K, V>, key: K, ms: number): void {
  const its = kept.get(key)
  // Never what keeps a process running.
  setTimeout(() => void (kept.get(key) === its && kept.delete(key)), ms).unref()
}
