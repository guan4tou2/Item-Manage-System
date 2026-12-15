import { offlineQueue } from '@/lib/offline/runtime'
import { listOfflineStocktakes } from '@/lib/offline/stocktake'

export interface Readiness {
  owner?: string
  items: number
  counts: number
  unreadable: boolean
}

export async function checkReadiness(owner?: string): Promise<Readiness> {
  if (!owner) return { owner, items: 0, counts: 0, unreadable: false }
  const [queue, stocktakes] = await Promise.allSettled([
    offlineQueue.storage.list(owner),
    listOfflineStocktakes(owner),
  ])
  return {
    owner,
    items: queue.status === 'fulfilled' ? queue.value.length : 0,
    counts:
      stocktakes.status === 'fulfilled'
        ? stocktakes.value.reduce((total, row) => total + row.counts.length, 0)
        : 0,
    unreadable: queue.status === 'rejected' || stocktakes.status === 'rejected',
  }
}
export function matchesReview(current: Readiness, previous: Readiness) {
  return (
    current.owner === previous.owner &&
    current.counts === previous.counts &&
    current.items === previous.items &&
    current.unreadable === previous.unreadable
  )
}
