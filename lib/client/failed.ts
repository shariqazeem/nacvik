import type { UseQueryResult } from '@tanstack/react-query'

/**
 * Nothing has come yet, and at least one try has failed. `isError` says so only between two tries: with nothing read, each
 * new one is "pending" again, so a page that goes by it says "didn't load", then nothing, then "didn't load".
 */
export const failed = (q: Pick<UseQueryResult, 'data' | 'isPlaceholderData' | 'errorUpdateCount'>): boolean => (q.data === undefined || q.isPlaceholderData) && q.errorUpdateCount > 0
