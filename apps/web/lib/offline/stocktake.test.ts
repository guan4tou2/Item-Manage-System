import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/lib/api/client'
import { listItems } from '@/lib/api/items'
import { getStocktake, scanStocktakeItem } from '@/lib/api/stocktakes'
import {
  listOfflineStocktakes, prepareOfflineStocktake, recordOfflineCount,
  syncOfflineStocktake,
} from './stocktake'

vi.mock('@/lib/api/items', () => ({ listItems: vi.fn() }))
vi.mock('@/lib/api/stocktakes', () => ({ getStocktake: vi.fn(), scanStocktakeItem: vi.fn() }))

const session = {
  id: 'stocktake-1', name: 'Pantry', status: 'open' as const,
  started_at: '2026-12-12T00:00:00Z', completed_at: null, item_count: 0, discrepancy_count: 0,
}

describe('offline stocktake', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getStocktake).mockResolvedValue({ ...session, items: [] })
    vi.mocked(listItems).mockResolvedValue({
      items: [{ id: 'item-1', owner_id: 'owner', name: 'Rice', quantity: 10, barcode: null } as never],
      total: 1, page: 1, per_page: 100,
    })
  })

  it('persists a snapshot, keeps conflicts, and removes counts only after accepted sync', async () => {
    let row = await prepareOfflineStocktake('owner', session, 'token')
    const previous = row
    row = await recordOfflineCount(row, {
      item_id: 'item-1', item_name: 'Rice', expected_quantity: 10,
      actual_quantity: 8, note: null, status: 'pending',
    })
    const capturedAt = row.counts[0]?.counted_at
    expect(capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    await expect(recordOfflineCount(previous, row.counts[0]!)).rejects.toThrow()
    expect((await listOfflineStocktakes('owner'))[0]?.counts).toHaveLength(1)
    expect(await listOfflineStocktakes('different-owner')).toEqual([])

    vi.mocked(scanStocktakeItem).mockRejectedValueOnce(new ApiError(409, {
      detail: { code: 'stocktake_baseline_changed', current_quantity: 11 },
    }))
    row = await syncOfflineStocktake(row, 'token')
    expect(row.counts[0]).toMatchObject({ status: 'conflict', current_quantity: 11 })
    expect(scanStocktakeItem).toHaveBeenCalledWith('stocktake-1', expect.objectContaining({
      item_id: 'item-1', expected_quantity: 10, actual_quantity: 8, counted_at: capturedAt,
    }), 'token')

    row = await recordOfflineCount(row, { ...row.counts[0]!, status: 'pending', expected_quantity: 11 })
    vi.mocked(scanStocktakeItem).mockResolvedValueOnce({} as never)
    row = await syncOfflineStocktake(row, 'token')
    expect(row.counts).toEqual([])
  })
})
