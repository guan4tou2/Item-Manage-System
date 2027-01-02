import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import enMessages from '@/messages/en.json'
import zhMessages from '@/messages/zh-TW.json'

import { ActivityFeed, describeActivity } from './activity-feed'
import { formatRelativeTime } from '@/lib/format/date'

let result: Record<string, unknown> = {}
vi.mock('@/lib/hooks/use-stats', () => ({
  useActivity: () => ({ refetch: vi.fn(), ...result }),
}))

const at = '2027-01-01T10:00:00Z'
const entry = (kind: string, summary: string, item_name: string | null = 'Milk') => ({
  kind,
  at,
  item_id: 'i1',
  item_name,
  summary,
})

function show(locale: 'en' | 'zh-TW' = 'en') {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'en' ? enMessages : zhMessages}>
      <ActivityFeed />
    </NextIntlClientProvider>,
  )
}

describe('describeActivity', () => {
  it('reads the delta after the item name and ignores the reason code', () => {
    expect(describeActivity(entry('quantity', 'Milk -1（inventory:use）'))).toEqual({
      key: 'quantityDown',
      values: { count: 1 },
    })
    expect(describeActivity(entry('quantity', 'Milk +4 (batch:add:69e363)'))).toEqual({
      key: 'quantityUp',
      values: { count: 4 },
    })
  })

  it('prefers the structured delta and borrower over parsing the summary', () => {
    expect(describeActivity({ ...entry('quantity', 'Milk changed'), delta: -3, reason: 'inventory:use' })).toEqual({
      key: 'quantityDown',
      values: { count: 3 },
    })
    expect(describeActivity({ ...entry('loan_out', 'Drill'), detail: 'Neighbour' })).toEqual({
      key: 'lentTo',
      values: { borrower: 'Neighbour' },
    })
  })

  it('falls back to a plain sentence when the summary is in an older format', () => {
    expect(describeActivity(entry('loan_out', 'lent Milk to someone'))).toEqual({ key: 'lent' })
    expect(describeActivity(entry('loan_out', 'lent Milk to 隔壁王太太'))).toEqual({
      key: 'lentTo',
      values: { borrower: '隔壁王太太' },
    })
    expect(describeActivity(entry('item_version', 'Milk snapshot'))).toEqual({ key: 'edited' })
    expect(describeActivity(entry('quantity', 'changed'))).toEqual({ key: 'quantityChanged' })
  })

  it('names the borrower when the API gives one', () => {
    expect(describeActivity(entry('loan_out', 'Milk（鄰居）'))).toEqual({
      key: 'lentTo',
      values: { borrower: '鄰居' },
    })
    expect(describeActivity(entry('loan_return', 'Milk'))).toEqual({ key: 'returned' })
  })
})

describe('ActivityFeed', () => {
  beforeEach(() => {
    result = {}
  })

  it('writes sentences from the catalogue and never prints the raw summary', () => {
    result = {
      data: [
        entry('quantity', 'Milk -1 (inventory:use)'),
        entry('loan_out', 'lent Milk to someone'),
        entry('item_version', 'Milk snapshot'),
      ],
    }
    show('zh-TW')
    const rows = screen.getAllByRole('link')
    expect(rows.map((row) => row.querySelector('span')?.textContent)).toEqual([
      'Milk減少1',
      '借出Milk',
      '變更Milk的資料',
    ])
    expect(document.body).not.toHaveTextContent(/snapshot|inventory:use|someone/)
    expect(rows[0]).toHaveAttribute('href', '/items/i1')
  })

  it('renders nothing when there is no activity', () => {
    result = { data: [] }
    expect(show().container).toBeEmptyDOMElement()
  })

  it('shows an error with retry when the read fails', () => {
    result = { isError: true, error: new Error('down') }
    show()
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.queryByText('No recent activity')).not.toBeInTheDocument()
  })
})

describe('formatRelativeTime', () => {
  const now = new Date(2027, 0, 2, 15, 0, 0)
  it('uses minutes and hours within the same day and never prints seconds', () => {
    expect(formatRelativeTime(new Date(2027, 0, 2, 14, 48).toISOString(), 'en', now)).toBe(
      '12 minutes ago',
    )
    expect(formatRelativeTime(new Date(2027, 0, 2, 11, 30).toISOString(), 'en', now)).toBe(
      '3 hours ago',
    )
  })
  it('switches to days, then to a date after a week', () => {
    expect(formatRelativeTime(new Date(2027, 0, 1, 23, 0).toISOString(), 'en', now)).toBe(
      'yesterday',
    )
    expect(formatRelativeTime(new Date(2026, 11, 1, 9, 0).toISOString(), 'en', now)).toBe(
      'Dec 1, 2026',
    )
  })
})
