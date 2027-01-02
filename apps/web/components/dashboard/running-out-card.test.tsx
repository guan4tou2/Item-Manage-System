import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import enMessages from '@/messages/en.json'

import { RunningOutCard } from './running-out-card'

const listRunningOut = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api/daily-use', () => ({ listRunningOut }))
vi.mock('@/lib/auth/use-auth', () => ({ useAccessToken: () => 'token' }))

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <RunningOutCard />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )

describe('RunningOutCard', () => {
  beforeEach(() => {
    listRunningOut.mockReset()
  })

  it('lists what is left and when it runs out', async () => {
    listRunningOut.mockResolvedValue([
      { item_id: 'a', item_name: 'Probiotics', remaining: 0, dose_unit: 'sachets', days_left: 0, runs_out_on: '2027-01-02' },
      { item_id: 'b', item_name: 'Fish oil', remaining: 8, dose_unit: 'capsules', days_left: 4, runs_out_on: '2027-01-06' },
    ])
    show()
    expect(await screen.findByRole('link', { name: /Probiotics/ })).toHaveTextContent('Probably finished')
    const row = screen.getByRole('link', { name: /Fish oil/ })
    expect(row).toHaveAttribute('href', '/items/b')
    expect(row).toHaveTextContent('About 8 capsules left')
    expect(row).toHaveTextContent('Around Jan 6, 2027')
  })

  it('renders nothing when nothing is running out', async () => {
    listRunningOut.mockResolvedValue([])
    const { container } = show()
    await waitFor(() => expect(listRunningOut).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('offers a retry when the read fails', async () => {
    listRunningOut.mockRejectedValue(new Error('down'))
    show()
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})
