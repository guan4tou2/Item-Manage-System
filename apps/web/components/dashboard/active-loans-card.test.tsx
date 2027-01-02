import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import enMessages from '@/messages/en.json'

import { ActiveLoansCard } from './active-loans-card'

const lists: Record<string, Record<string, unknown>> = {}
let details: Record<string, unknown> = {}
vi.mock('@/lib/hooks/use-items', () => ({
  useItems: (filters: { loan: string }) => ({ refetch: vi.fn(), ...lists[filters.loan] }),
}))
vi.mock('@/lib/hooks/use-stats', () => ({
  useActiveLoans: () => ({ refetch: vi.fn(), ...details }),
}))

const show = () =>
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <ActiveLoansCard />
    </NextIntlClientProvider>,
  )

describe('ActiveLoansCard', () => {
  beforeEach(() => {
    lists.borrowed = { data: { items: [], total: 0 } }
    lists.overdue = { data: { items: [], total: 0 } }
    details = { data: [] }
  })

  it('renders nothing when nothing is on loan', () => {
    expect(show().container).toBeEmptyDOMElement()
  })

  it('puts overdue loans first with borrower and due date', () => {
    const drill = { id: 'drill', name: 'Drill' }
    const bank = { id: 'bank', name: 'Power bank' }
    lists.borrowed = { data: { items: [bank, drill], total: 2 } }
    lists.overdue = { data: { items: [drill], total: 1 } }
    details = {
      data: [
        { item_id: 'drill', borrower_label: 'Neighbour', expected_return: '2026-12-29' },
        { item_id: 'bank', borrower_label: null, expected_return: null },
      ],
    }
    show()
    const rows = screen.getAllByRole('link')
    expect(rows[0]).toHaveTextContent('Drill')
    expect(rows[0]).toHaveTextContent('Lent to Neighbour · Due back Dec 29, 2026')
    expect(rows[0]).toHaveTextContent('Overdue')
    expect(rows[1]).toHaveTextContent('Power bank')
    expect(rows[1]).not.toHaveTextContent('Overdue')
  })

  it('still lists shared items when the borrower details cannot be read', () => {
    lists.borrowed = { data: { items: [{ id: 'drill', name: 'Drill' }], total: 1 } }
    details = { isError: true }
    show()
    expect(screen.getByRole('link', { name: 'Drill' })).toHaveAttribute('href', '/items/drill')
  })

  // RO-02／RO-13：預計歸還日與逾期在物品上，受邀成員不必讀得到明細也看得到
  it('shows the due date and the overdue mark from the item itself', () => {
    lists.borrowed = {
      data: { items: [{ id: 'drill', name: 'Drill', loans_active: 1, loan_due: '2020-03-05', loan_overdue: true }], total: 1 },
    }
    details = { data: [] }
    show()
    const row = screen.getByRole('link', { name: /Drill/ })
    expect(row).toHaveTextContent(/2020/)
    expect(row).toHaveTextContent('Overdue')
  })

  it('shows an error, not an empty block, when the list cannot be read', () => {
    lists.borrowed = { isError: true, error: new Error('down') }
    show()
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })
})
