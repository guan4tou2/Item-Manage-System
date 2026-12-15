import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { expect, it, vi } from 'vitest'

import { listFoodOverview } from '@/lib/api/food'
import en from '@/messages/en.json'
import { FoodPanel } from './food-panel'

vi.mock('@/lib/api/food', () => ({ listFoodOverview: vi.fn() }))
vi.mock('@/lib/auth/use-auth', () => ({ useAccessToken: () => 'jwt' }))
vi.mock('@/lib/preferences/use-preferences', () => ({ usePreferences: () => ({ data: { currency: 'TWD' } }) }))

it('shows priority food with open and storage details, meal ideas, and known waste costs', async () => {
  const today = '2026-12-12'
  vi.mocked(listFoodOverview).mockResolvedValue({
    today, month: '2026-12', total_known_cost: '25.00',
    priority: [{
      item_id: 'milk', item_name: 'Milk', unit: 'bottle', batch_id: 'batch', opening_id: 'open',
      quantity: 2, expiry: today, storage_zone: 'chilled',
    }],
    expired: [],
    waste: [{
      item_id: 'lettuce', item_name: 'Lettuce', unit: '', reason: 'waste', quantity: 1, cost: '25.00',
    }],
    recipes: [{ key: 'oats_milk', items: [{ id: 'milk', name: 'Milk' }, { id: 'oats', name: 'Oats' }] }],
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider messages={en} locale="en" timeZone="Asia/Taipei">
        <FoodPanel />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
  expect(await screen.findByText('Opened · Refrigerated')).toBeInTheDocument()
  expect(within(screen.getByText('Use today').closest('section')!).getByRole('link', { name: 'Milk' })).toHaveAttribute('href', '/items/milk')
  expect(screen.getByText('Milk and oat porridge')).toBeInTheDocument()
  expect(screen.getByText('Known waste cost NT$25')).toBeInTheDocument()
  expect(screen.getByText('Other waste')).toBeInTheDocument()
})
