import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import enMessages from '@/messages/en.json'

import DashboardPage from './page'

vi.mock('@/components/dashboard/return-summary', () => ({ DashboardReturnSummary: () => null }))
vi.mock('@/components/dashboard/welcome-setup', () => ({
  WelcomeSetupButton: () => <button type="button">Set up household spaces</button>,
}))
vi.mock('@/components/home/dashboard-tools', () => ({
  DashboardTools: () => <div role="search" />,
}))
vi.mock('@/components/home/reminders', () => ({ Reminders: () => null }))
vi.mock('@/components/dashboard/frequent-use-card', () => ({ FrequentUseCard: () => null }))
vi.mock('@/components/dashboard/unplaced-row', () => ({ UnplacedRow: () => null }))
vi.mock('@/components/dashboard/running-out-card', () => ({ RunningOutCard: () => null }))
vi.mock('@/components/dashboard/vouchers-card', () => ({ VouchersCard: () => null }))
vi.mock('@/components/dashboard/active-loans-card', () => ({ ActiveLoansCard: () => null }))
vi.mock('@/components/dashboard/activity-feed', () => ({ ActivityFeed: () => null }))

let total: number | undefined
let readOnly = false
let groups: { is_owner: boolean }[] | undefined = []
vi.mock('@/lib/hooks/use-groups', () => ({ useGroups: () => ({ data: groups, isError: false }) }))
vi.mock('@/lib/auth/use-readonly', () => ({ useReadOnly: () => readOnly }))
vi.mock('@/lib/hooks/use-items', () => ({
  useItems: (filters: { expiry?: string }) =>
    filters.expiry
      ? { data: { items: [], total: filters.expiry === 'expired' ? 2 : 0 }, refetch: vi.fn() }
      : { data: total === undefined ? undefined : { items: [], total }, isError: false },
}))
vi.mock('@/lib/hooks/use-stats', () => ({
  useLowStock: () => ({
    data: [{ item_id: 'a', name: 'Rice', quantity: 0, min_quantity: 2, deficit: 2 }],
  }),
}))

const show = () =>
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <DashboardPage />
    </NextIntlClientProvider>,
  )

describe('DashboardPage', () => {
  beforeEach(() => {
    total = 12
    readOnly = false
    groups = []
  })

  it('leads with search, then expiry before low stock, with one primary action', () => {
    show()
    const expiry = screen.getByTestId('expiry-card')
    const lowStock = screen.getByRole('heading', { name: 'Low stock' })
    expect(
      screen.getByRole('search').compareDocumentPosition(expiry) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(expiry.compareDocumentPosition(lowStock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Add item' })).toHaveAttribute('href', '/items/new')
  })

  it('shows a first-run block with one primary action instead of empty blocks', () => {
    total = 0
    show()
    expect(screen.getByRole('heading', { name: 'No items yet' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Set up household spaces' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Add an item now' })).toHaveAttribute(
      'href',
      '/items/new',
    )
    expect(screen.queryByTestId('expiry-card')).not.toBeInTheDocument()
    expect(screen.queryByRole('search')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Add item' })).not.toBeInTheDocument()
  })

  it('never offers household setup to someone who joined an existing household', () => {
    total = 0
    groups = [{ is_owner: false }]
    show()
    expect(screen.getByRole('heading', { name: 'No shared items yet' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Set up household spaces' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Add item' })).toHaveAttribute('href', '/items/new')
  })

  it('waits for household membership before offering setup', () => {
    total = 0
    groups = undefined
    show()
    expect(screen.queryByTestId('first-run')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('gives a read-only member nothing to create', () => {
    total = 0
    readOnly = true
    show()
    expect(screen.getByRole('heading', { name: 'Nothing to view yet' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Set up household spaces' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open family sharing' })).toHaveAttribute(
      'href',
      '/collaboration',
    )
  })

  it('waits for the item count before choosing between first-run and the blocks', () => {
    total = undefined
    show()
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.queryByTestId('first-run')).not.toBeInTheDocument()
    expect(screen.queryByTestId('expiry-card')).not.toBeInTheDocument()
  })
})
