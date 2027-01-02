import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import enMessages from '@/messages/en.json'

import { ExpiryCard } from './expiry-card'
import { daysFromToday } from '@/lib/format/date'

type Result = {
  data?: { items: unknown[]; total: number }
  isError?: boolean
  isFetching?: boolean
  error?: unknown
  refetch?: () => void
}
const results: Record<string, Result> = {}

vi.mock('@/lib/hooks/use-items', () => ({
  useItems: (filters: { expiry: string }) => ({ refetch: vi.fn(), ...results[filters.expiry] }),
}))

function shift(days: number) {
  return new Date(Date.now() + 8 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10)
}
const item = (name: string, days: number) => ({ id: name, name, soonest_expiry: shift(days) })

function show() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <ExpiryCard />
    </NextIntlClientProvider>,
  )
}

describe('ExpiryCard', () => {
  beforeEach(() => {
    results.expired = { data: { items: [], total: 0 } }
    results.expiring_soon = { data: { items: [], total: 0 } }
  })

  it('links each count to the same filtered list and names the most urgent items', () => {
    results.expired = { data: { items: [item('Milk', -3)], total: 4 } }
    results.expiring_soon = { data: { items: [item('Eggs', 0), item('Tofu', 5)], total: 2 } }
    show()

    const expired = screen.getByRole('link', { name: /Expired/ })
    expect(expired).toHaveAttribute('href', '/items?expiry=expired&sort=expiry_asc')
    expect(expired).toHaveTextContent('4 items')
    expect(screen.getByRole('link', { name: /Expiring within 7 days/ })).toHaveAttribute(
      'href',
      '/items?expiry=expiring_soon&sort=expiry_asc',
    )
    expect(screen.getByRole('link', { name: /Milk/ })).toHaveTextContent('3 days overdue')
    expect(screen.getByRole('link', { name: /Eggs/ })).toHaveTextContent('Expires today')
    expect(screen.getByRole('link', { name: /Tofu/ })).toHaveTextContent('5 days left')
  })

  it('shows a quiet all-clear line only when both counts are zero', () => {
    show()
    expect(screen.getByText(enMessages.dashboard.expiry.allGood)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('omits the group that has nothing in it', () => {
    results.expiring_soon = { data: { items: [item('Eggs', 2)], total: 1 } }
    show()
    expect(screen.queryByRole('link', { name: /^Expired/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Expiring within 7 days/ })).toHaveTextContent('1 item')
  })

  it('shows a skeleton while loading', () => {
    results.expired = {}
    show()
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    expect(screen.queryByText(enMessages.dashboard.expiry.allGood)).not.toBeInTheDocument()
  })

  it('never reports all clear when a read fails, and retries only the failed read', async () => {
    const refetch = vi.fn()
    const healthy = vi.fn()
    results.expired = { isError: true, error: new Error('down'), refetch }
    results.expiring_soon = { data: { items: [], total: 0 }, refetch: healthy }
    show()

    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.queryByText(enMessages.dashboard.expiry.allGood)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(healthy).not.toHaveBeenCalled()
  })
})

describe('daysFromToday', () => {
  it('counts calendar days in Taipei, negative once past', () => {
    const now = new Date('2027-01-02T20:30:00Z') // 2027-01-03 04:30 in Taipei
    expect(daysFromToday('2027-01-03', now)).toBe(0)
    expect(daysFromToday('2027-01-01', now)).toBe(-2)
    expect(daysFromToday('2027-01-10', now)).toBe(7)
  })
})
