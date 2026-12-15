import { expect, it, vi } from 'vitest'
import { checkReadiness, matchesReview } from './update-readiness'

const { items, counts } = vi.hoisted(() => ({ items: vi.fn(), counts: vi.fn() }))
vi.mock('@/lib/offline/runtime', () => ({ offlineQueue: { storage: { list: items } } }))
vi.mock('@/lib/offline/stocktake', () => ({ listOfflineStocktakes: counts }))

it('reviews only this account and rechecks changes and conflicts', async () => {
  await checkReadiness()
  expect(items).not.toHaveBeenCalled()
  expect(counts).not.toHaveBeenCalled()
  items.mockResolvedValue([{ status: 'failed' }])
  counts.mockResolvedValue([{ counts: [{ conflict: true }, {}] }, { counts: [{}] }])
  const current = await checkReadiness('one')
  expect(items).toHaveBeenCalledWith('one')
  expect(counts).toHaveBeenCalledWith('one')
  expect(current).toEqual({ owner: 'one', items: 1, counts: 3, unreadable: false })
  expect(matchesReview(current, await checkReadiness('one'))).toBe(true)
  expect(matchesReview(current, await checkReadiness('two'))).toBe(false)
  counts.mockResolvedValueOnce([])
  expect(matchesReview(current, await checkReadiness('one'))).toBe(false)
  items.mockRejectedValueOnce(new Error('blocked'))
  expect(await checkReadiness('one')).toMatchObject({ counts: 3, unreadable: true })
})
