import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import enMessages from '@/messages/en.json'

import { LowStockCard } from './low-stock-card'

let result: Record<string, unknown> = {}
vi.mock('@/lib/hooks/use-stats', () => ({
  useLowStock: () => ({ refetch: vi.fn(), ...result }),
}))

const show = () =>
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <LowStockCard />
    </NextIntlClientProvider>,
  )

describe('LowStockCard', () => {
  beforeEach(() => {
    result = {}
  })

  it('renders nothing when no item is below its minimum', () => {
    result = { data: [] }
    const { container } = show()
    expect(container).toBeEmptyDOMElement()
  })

  it('lists each item with stock on hand, the shortfall and a restock link', () => {
    result = {
      data: [{ item_id: 'a', name: 'AA batteries', quantity: 2, min_quantity: 8, deficit: 6 }],
    }
    show()
    const row = screen.getByRole('link', { name: /AA batteries/ })
    expect(row).toHaveAttribute('href', '/items/a')
    expect(row).toHaveTextContent('2 of 8')
    expect(row).toHaveTextContent('6 short')
    expect(screen.getByRole('link', { name: 'Review restock' })).toHaveAttribute(
      'href',
      '/shopping',
    )
  })

  it('shows an error with retry instead of hiding the block when the read fails', () => {
    result = { isError: true, error: new Error('down') }
    show()
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})
