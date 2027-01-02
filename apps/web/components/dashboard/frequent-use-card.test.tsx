import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import enMessages from '@/messages/en.json'

import { FrequentUseCard } from './frequent-use-card'

const api = vi.hoisted(() => ({ listFrequentUse: vi.fn(), adjustInventory: vi.fn(), undoAdjustment: vi.fn() }))
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
let readOnly = false
vi.mock('@/lib/api/inventory', () => api)
vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/auth/use-auth', () => ({ useAccessToken: () => 'token' }))
vi.mock('@/lib/auth/use-readonly', () => ({ useReadOnly: () => readOnly }))

const COFFEE = { item_id: 'a', item_name: 'Coffee', unit: 'packs', location: 'Kitchen', available: 3, amount: 2 }
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <FrequentUseCard />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )

describe('FrequentUseCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    readOnly = false
    api.listFrequentUse.mockResolvedValue([COFFEE])
  })

  it('records the usual amount with one press and can undo it', async () => {
    api.adjustInventory.mockResolvedValue({ id: 'move', quantity: 1, delta: -2 })
    api.undoAdjustment.mockResolvedValue({})
    show()
    const use = await screen.findByRole('button', { name: 'Use 2 packs: Coffee' })
    expect(screen.getByRole('link')).toHaveTextContent('3 packs left · Kitchen')
    api.listFrequentUse.mockResolvedValue([{ ...COFFEE, available: 1, amount: 1 }])
    await userEvent.click(use)
    await screen.findByRole('button', { name: 'Use 1 packs: Coffee' })
    expect(api.adjustInventory).toHaveBeenCalledWith(
      'a', { request_id: expect.any(String), reason: 'use', amount: 2, measure: 'unit' }, 'token',
    )
    const [message, options] = toast.mock.calls[0]!
    expect(message).toBe('Used 2 packs of Coffee')
    await options.action.onClick()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Restored the quantity of Coffee'))
    expect(api.undoAdjustment).toHaveBeenCalledWith('a', 'move', 'token')
  })

  it('retries a lost request under the same id, and a new use under a new one', async () => {
    api.adjustInventory.mockRejectedValueOnce(new TypeError('network'))
    api.adjustInventory.mockResolvedValue({ id: 'move', quantity: 3, delta: 0 })
    show()
    const press = async () => userEvent.click(await screen.findByRole('button', { name: /^Use/ }))
    await press()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await press()
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(1))
    await press()
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(2))
    const ids = api.adjustInventory.mock.calls.map(([, body]) => body.request_id)
    expect(ids[1]).toBe(ids[0])
    expect(ids[2]).not.toBe(ids[0])
  })

  it('says so right away when offline instead of sending later', async () => {
    show()
    const use = await screen.findByRole('button', { name: /^Use/ })
    onlineManager.setOnline(false)
    try {
      api.adjustInventory.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      await userEvent.click(use)
      expect(await screen.findByRole('alert')).toBeInTheDocument()
      expect(use).toBeEnabled()
    } finally {
      onlineManager.setOnline(true)
    }
    expect(api.adjustInventory).toHaveBeenCalledTimes(1)
  })

  it('offers no button once nothing is left', async () => {
    api.listFrequentUse.mockResolvedValue([{ ...COFFEE, available: 0 }])
    show()
    expect(await screen.findByRole('link')).toHaveTextContent('Out of stock')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('stays away while there is no history and for viewers', async () => {
    api.listFrequentUse.mockResolvedValue([])
    const empty = show()
    await waitFor(() => expect(api.listFrequentUse).toHaveBeenCalled())
    expect(empty.container).toBeEmptyDOMElement()
    empty.unmount()
    api.listFrequentUse.mockClear()
    readOnly = true
    expect(show().container).toBeEmptyDOMElement()
    expect(api.listFrequentUse).not.toHaveBeenCalled()
  })

  it('offers a retry when the read fails', async () => {
    api.listFrequentUse.mockRejectedValue(new Error('down'))
    show()
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})
