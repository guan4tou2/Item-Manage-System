import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/lib/api/client'
import * as itemsApi from '@/lib/api/items'
import * as stocktakeApi from '@/lib/api/stocktakes'
import { useAuthStore } from '@/lib/auth/auth-store'
import enMessages from '@/messages/en.json'

import { StocktakesClient } from './stocktakes-client'

vi.mock('@/lib/auth/use-auth', () => ({
  useAccessToken: () => 'jwt',
  useCurrentUser: () => useAuthStore((state) => state.user),
}))

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

vi.mock('@/lib/api/items', () => ({
  listItems: vi.fn(),
  getItem: vi.fn(),
}))

vi.mock('@/lib/api/stocktakes', () => ({
  cancelStocktake: vi.fn(),
  completeStocktake: vi.fn(),
  createStocktake: vi.fn(),
  getStocktake: vi.fn(),
  listStocktakes: vi.fn(),
  scanStocktakeItem: vi.fn(),
}))

function renderClient() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <StocktakesClient />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

const openStocktake = {
  id: 'st_1',
  name: 'June stocktake',
  status: 'open' as const,
  started_at: '2026-06-19T03:00:00Z',
  completed_at: null,
  item_count: 1,
  discrepancy_count: 1,
}

const detail = {
  ...openStocktake,
  items: [
    {
      id: 1,
      item_id: 'item_1',
      expected_quantity: 10,
      actual_quantity: 8,
      note: 'Shelf count',
      scanned_at: '2026-06-19T03:10:00Z',
    },
  ],
}

const item = {
  id: 'item_1',
  name: 'Batteries',
  description: null,
  quantity: 10,
  min_quantity: null,
  track_batches: false,
  notes: null,
  is_favorite: false,
  image_id: null,
  warehouse_id: null,
  owner_id: 'user_1',
  owner_username: 'owner',
  created_at: '2026-06-19T03:00:00Z',
  updated_at: '2026-06-19T03:00:00Z',
  category: null,
  location: null,
  tags: [],
}

const matchedItem = { ...item, id: 'item_2', name: 'Labels', quantity: 5 }
const overItem = { ...item, id: 'item_3', name: 'Markers', quantity: 1 }

/** 物品下拉在物品清單載入前是停用且沒有選項的；先等選項出現再操作，測試才不依賴查詢回來的時機。 */
async function readyItemSelect() {
  const select = await screen.findByLabelText('Item')
  await waitFor(() => {
    expect(within(select).getAllByRole('option').length).toBeGreaterThan(1)
  })
  return select
}

describe('StocktakesClient', () => {
  beforeEach(() => {
    useAuthStore.setState({ accessToken: 'jwt', user: { id: 'user_1', is_read_only: false } as never })
    vi.clearAllMocks()
    vi.mocked(stocktakeApi.listStocktakes).mockResolvedValue([openStocktake])
    vi.mocked(stocktakeApi.getStocktake).mockResolvedValue(detail)
    vi.mocked(stocktakeApi.createStocktake).mockResolvedValue({
      ...openStocktake,
      id: 'st_2',
      name: 'July stocktake',
      item_count: 0,
      discrepancy_count: 0,
    })
    vi.mocked(stocktakeApi.scanStocktakeItem).mockResolvedValue({
      id: 2,
      item_id: 'item_1',
      expected_quantity: 10,
      actual_quantity: 9,
      note: null,
      scanned_at: '2026-06-19T03:12:00Z',
    })
    vi.mocked(stocktakeApi.completeStocktake).mockResolvedValue({
      ...detail,
      status: 'completed',
      completed_at: '2026-06-19T03:20:00Z',
    })
    vi.mocked(stocktakeApi.cancelStocktake).mockResolvedValue({
      ...openStocktake,
      status: 'cancelled',
      completed_at: '2026-06-19T03:20:00Z',
    })
    vi.mocked(itemsApi.listItems).mockResolvedValue({
      items: [item, matchedItem, overItem],
      total: 3,
      page: 1,
      per_page: 25,
    })
  })

  it('renders stocktake status and discrepancy detail', async () => {
    renderClient()

    expect(await screen.findByText('June stocktake')).toBeInTheDocument()
    expect(await screen.findByText('Batteries')).toBeInTheDocument()
    expect(await screen.findByText('-2')).toBeInTheDocument()
  })

  it('shows the name of a previously counted item outside the picker page', async () => {
    vi.mocked(itemsApi.listItems).mockResolvedValueOnce({
      items: [matchedItem],
      total: 30,
      page: 1,
      per_page: 25,
    })
    vi.mocked(itemsApi.getItem).mockResolvedValueOnce(item)
    renderClient()

    expect(await screen.findByRole('link', { name: 'Batteries' })).toBeInTheDocument()
    expect(itemsApi.getItem).toHaveBeenCalledWith(item.id, 'jwt')
    expect(itemsApi.listItems).toHaveBeenCalledTimes(1)
  })

  it('creates a new stocktake session', async () => {
    renderClient()

    fireEvent.change(await screen.findByLabelText('Session name'), {
      target: { value: 'July stocktake' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Start stocktake' }))

    await waitFor(() => {
      expect(stocktakeApi.createStocktake).toHaveBeenCalledWith(
        { name: 'July stocktake' },
        'jwt',
      )
    })
  })

  it('scans an item with actual quantity', async () => {
    renderClient()

    fireEvent.change(await readyItemSelect(), {
      target: { value: 'item_1' },
    })
    fireEvent.change(screen.getByLabelText('Actual quantity'), {
      target: { value: '9' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Record count' }))

    await waitFor(() => {
      expect(stocktakeApi.scanStocktakeItem).toHaveBeenCalledWith(
        'st_1',
        { item_id: 'item_1', actual_quantity: 9, note: null },
        'jwt',
      )
    })
  })

  it('finds an owned item beyond the first 100 and keeps the choice while searching', async () => {
    const lastItem = { ...item, id: 'item_101', name: 'Zinc screws' }
    const sharedItem = { ...item, id: 'shared', owner_id: 'someone-else', name: 'Shared screws' }
    vi.mocked(itemsApi.listItems).mockImplementation(async ({ page = 1, q }) => ({
      items: q ? [sharedItem] : page === 5 ? [lastItem, sharedItem] : [item],
      total: q ? 1 : 102,
      page,
      per_page: 25,
    }))
    renderClient()
    const picker = await readyItemSelect()
    expect(itemsApi.listItems).toHaveBeenCalledTimes(1)
    for (let page = 2; page <= 5; page++) {
      fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
      await screen.findByText(`Page ${page} of 5`)
    }
    expect(within(picker).getByRole('option', { name: 'Zinc screws (10)' })).toBeInTheDocument()
    expect(within(picker).queryByRole('option', { name: 'Shared screws (10)' })).not.toBeInTheDocument()
    fireEvent.change(picker, { target: { value: lastItem.id } })
    fireEvent.change(screen.getByLabelText('Actual quantity'), { target: { value: '0' } })
    fireEvent.change(screen.getByLabelText('Find an item'), { target: { value: '  screws  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    await screen.findByText('No items you can count match this search.')
    expect(itemsApi.listItems).toHaveBeenLastCalledWith(
      { q: 'screws', page: 1, perPage: 25, sort: 'name_asc', ownerScope: 'mine' },
      'jwt',
    )
    expect(picker).toHaveValue(lastItem.id)
    fireEvent.click(screen.getByRole('button', { name: 'Record count' }))
    await waitFor(() => {
      expect(stocktakeApi.scanStocktakeItem).toHaveBeenCalledWith(
        'st_1', { item_id: lastItem.id, actual_quantity: 0, note: null }, 'jwt',
      )
    })
  })

  it('retries the failed item page and lets the user continue through their items', async () => {
    vi.mocked(itemsApi.listItems)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        items: [matchedItem],
        total: 26,
        page: 1,
        per_page: 25,
      })
      .mockResolvedValueOnce({ items: [item], total: 26, page: 2, per_page: 25 })
    renderClient()

    expect(await screen.findByText('Could not load items.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading items' }))
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(await screen.findByRole('option', { name: 'Batteries (10)' })).toBeInTheDocument()
  })

  it('rejects fractional, exponent, negative, and out-of-range counts and clears quantity on item change', async () => {
    renderClient()
    const picker = await readyItemSelect()
    const quantity = screen.getByLabelText('Actual quantity')
    const submit = screen.getByRole('button', { name: 'Record count' })
    fireEvent.change(picker, { target: { value: item.id } })

    for (const value of ['1.25', '2e1', '-1', '2147483648']) {
      fireEvent.change(quantity, { target: { value } })
      expect(quantity).toHaveAttribute('aria-invalid', 'true')
      expect(submit).toBeDisabled()
    }
    fireEvent.change(quantity, { target: { value: '12' } })
    expect(submit).toBeEnabled()
    fireEvent.change(picker, { target: { value: matchedItem.id } })
    expect(quantity).toHaveValue(null)
    expect(submit).toBeDisabled()
    expect(stocktakeApi.scanStocktakeItem).not.toHaveBeenCalled()
  })

  it('clears scan inputs, focuses the next item, and announces readiness', async () => {
    renderClient()

    const itemSelect = await readyItemSelect()
    fireEvent.change(itemSelect, {
      target: { value: 'item_1' },
    })
    fireEvent.change(screen.getByLabelText('Actual quantity'), {
      target: { value: '9' },
    })
    fireEvent.change(screen.getByLabelText('Note'), {
      target: { value: 'Shelf A' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Record count' }))

    await waitFor(() => {
      expect(stocktakeApi.scanStocktakeItem).toHaveBeenCalled()
    })

    expect(screen.getByText('Recorded, ready for next item')).toBeInTheDocument()
    expect(screen.getByLabelText('Actual quantity')).toHaveValue(null)
    expect(screen.getByLabelText('Note')).toHaveValue('')
    await waitFor(() => expect(itemSelect).toHaveFocus())
  })

  it('groups scanned rows by discrepancy status', async () => {
    vi.mocked(stocktakeApi.getStocktake).mockResolvedValue({
      ...openStocktake,
      item_count: 3,
      discrepancy_count: 2,
      items: [
        {
          id: 1,
          item_id: 'item_2',
          expected_quantity: 5,
          actual_quantity: 5,
          note: null,
          scanned_at: '2026-06-19T03:10:00Z',
        },
        {
          id: 2,
          item_id: 'item_1',
          expected_quantity: 10,
          actual_quantity: 8,
          note: null,
          scanned_at: '2026-06-19T03:12:00Z',
        },
        {
          id: 3,
          item_id: 'item_3',
          expected_quantity: 1,
          actual_quantity: 4,
          note: null,
          scanned_at: '2026-06-19T03:14:00Z',
        },
      ],
    })

    renderClient()

    const matched = await screen.findByRole('region', { name: 'Matched (1)' })
    const missing = screen.getByRole('region', { name: 'Missing (1)' })
    const over = screen.getByRole('region', { name: 'Over-counted (1)' })

    expect(within(matched).getByText('Labels')).toBeInTheDocument()
    expect(within(missing).getByText('Batteries')).toBeInTheDocument()
    expect(within(over).getByText('Markers')).toBeInTheDocument()
  })

  it('completes an open stocktake immediately when there are no discrepancies', async () => {
    vi.mocked(stocktakeApi.listStocktakes).mockResolvedValue([
      { ...openStocktake, discrepancy_count: 0 },
    ])
    vi.mocked(stocktakeApi.getStocktake).mockResolvedValue({
      ...detail,
      discrepancy_count: 0,
      items: [
        {
          id: 1,
          item_id: 'item_1',
          expected_quantity: 10,
          actual_quantity: 10,
          note: null,
          scanned_at: '2026-06-19T03:10:00Z',
        },
      ],
    })

    renderClient()

    const complete = await screen.findByRole('button', { name: 'Complete stocktake' })
    await waitFor(() => expect(complete).toBeEnabled())
    fireEvent.click(complete)

    await waitFor(() => {
      expect(stocktakeApi.completeStocktake).toHaveBeenCalledWith('st_1', 'jwt')
    })
  })

  it('confirms completion when discrepancies exist', async () => {
    renderClient()

    const complete = await screen.findByRole('button', { name: 'Complete stocktake' })
    await waitFor(() => expect(complete).toBeEnabled())
    fireEvent.click(complete)

    expect(screen.getByText('Complete with discrepancies?')).toBeInTheDocument()
    expect(screen.getByText('Matched 0 · Missing 1 · Over-counted 0 · Total delta -2')).toBeInTheDocument()
    expect(stocktakeApi.completeStocktake).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Complete anyway' }))

    await waitFor(() => {
      expect(stocktakeApi.completeStocktake).toHaveBeenCalledWith('st_1', 'jwt')
    })
  })

  it('recovers a failed record load before allowing completion', async () => {
    vi.mocked(stocktakeApi.getStocktake).mockRejectedValueOnce(new ApiError(503, null))
    renderClient()

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the latest stocktake records.')
    const complete = screen.getByRole('button', { name: 'Complete stocktake' })
    expect(complete).toBeDisabled()
    expect(stocktakeApi.completeStocktake).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Reload stocktake records' }))
    await waitFor(() => expect(complete).toBeEnabled())
    fireEvent.click(complete)
    expect(screen.getByText('Matched 0 · Missing 1 · Over-counted 0 · Total delta -2')).toBeInTheDocument()
  })

  it.each([
    [
      { code: 'stocktake_insufficient_quantity', item_id: 'item_1' },
      'The adjustment for Batteries would leave stock below zero. Check the original count or cancel and start a new stocktake.',
    ],
    [
      { code: 'stocktake_item_unavailable', item_id: 'missing-item' },
      'The item missing-item is no longer available. Cancel this stocktake and start a new one.',
    ],
    [
      { code: 'stocktake_recount_required', item_id: 'item_1' },
      'Another stocktake adjusted Batteries after your count. Recount it, record the new quantity in this stocktake, then try again.',
    ],
    ['stocktake already resolved', 'Could not update stocktake.'],
  ])('explains completion errors and keeps the session available', async (detail, message) => {
    vi.mocked(stocktakeApi.completeStocktake).mockRejectedValueOnce(new ApiError(409, { detail }))
    renderClient()
    await readyItemSelect()
    const complete = screen.getByRole('button', { name: 'Complete stocktake' })
    await waitFor(() => expect(complete).toBeEnabled())
    fireEvent.click(complete)
    fireEvent.click(screen.getByRole('button', { name: 'Complete anyway' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
    expect(screen.getByRole('button', { name: 'Cancel stocktake' })).toBeEnabled()
  })
})

describe('StocktakesClient read-only viewer (Phase 30)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(stocktakeApi.listStocktakes).mockResolvedValue([openStocktake])
    vi.mocked(stocktakeApi.getStocktake).mockResolvedValue(detail)
    vi.mocked(itemsApi.listItems).mockResolvedValue({
      items: [item, matchedItem, overItem],
      total: 3,
      page: 1,
      per_page: 25,
    })
  })

  afterEach(() => {
    useAuthStore.setState({ accessToken: null, user: null })
  })

  it('hides create, counting and resolve entries for viewers', async () => {
    useAuthStore.setState({ accessToken: 'jwt', user: { id: "viewer-1", is_read_only: true } as never })
    renderClient()

    expect(await screen.findByText('June stocktake')).toBeInTheDocument()
    expect(screen.queryByText('New session')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start stocktake' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Record count' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel stocktake' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Complete stocktake' })).not.toBeInTheDocument()
  })

  it('keeps all entries for writers (zero regression)', async () => {
    useAuthStore.setState({ accessToken: 'jwt', user: { id: "writer-1", is_read_only: false } as never })
    renderClient()

    expect(await screen.findByText('June stocktake')).toBeInTheDocument()
    expect(screen.getByText('New session')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Record count' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Complete stocktake' })).toBeInTheDocument()
  })
})
