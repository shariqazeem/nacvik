import type { Strategy } from './learn'

/**
 * The basics, which it practises from the moment you connect, before it has your strategy: what Learn teaches
 * first. A level the price has held, the 1-hour trend, a stop on every trade with a take profit twice as far, and
 * its starting size. Never tuned to recent prices: they're the textbook, and its practice on them shows how the
 * textbook does now. They never count toward ready; your trades replace them.
 */
export const BASICS: Omit<Strategy, 'markets'> = {
  sides: ['long', 'short'],
  withTrendOnly: true,
  entry: 'level',
  maxMove1h: 0.03,
  leverage: 3,
  marginPct: 0.1,
  stopPct: 0.015,
  targetPct: 0.03,
  cooldownMin: 60,
  maxPerDay: 3,
  rules: [
    'Trade with the 1-hour trend: long at a level the price has held while it’s up, short at a level it turned from while it’s down.',
    'A stop on every trade, 1.5% away, and a take profit twice as far.',
    'Its starting size: $25 at 3×, three trades a day at most, an hour’s wait after a loss.',
  ],
  by: 'rules',
}

/** The basics, on the pairs it looks at now. */
export const basicsOn = (markets: Strategy['markets']): Strategy => ({ ...BASICS, markets })

/** In a sentence, for its work. */
export const BASICS_WORDS = 'a level the price has held, the 1-hour trend, a stop on every trade, $25 at 3×'
