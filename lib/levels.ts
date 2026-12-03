/**
 * What price did at a level, from the level's own history, never from where price is now: a level of swing
 * lows held (price came down to it and bounced), a level of swing highs turned price down, and a level of
 * both turned it either way. Where price sits only says whether a level is support (below) or resistance
 * (above); with price on a level that flips by the cent, and the history doesn't.
 */
export type LevelWas = 'held' | 'turned down' | 'turned'

export const levelWas = (l: { touches: number; highs: number; lows: number }): LevelWas =>
  l.lows >= l.touches ? 'held' : l.highs >= l.touches ? 'turned down' : 'turned'

/** "a level it bounced off before", "… turned down from before", "… turned at before". */
export const levelBefore = (was: LevelWas | null | undefined): string =>
  was === 'held' ? 'a level it bounced off before' : was === 'turned down' ? 'a level it turned down from before' : 'a level it turned at before'
