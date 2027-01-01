import { render, screen, within } from '@testing-library/react'
import type { Route } from 'next'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ pathname: '/settings/notifications' }))
vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }))

import { SectionLayout } from './section-nav'

const groups = [
  { items: [{ href: '/settings' as Route, label: '設定總覽', exact: true }] },
  {
    label: '通知與提醒',
    items: [
      { href: '/settings/notifications' as Route, label: '通知偏好' },
      { href: '/settings/reminders' as Route, label: '提醒排程' },
    ],
  },
]

describe('SectionLayout', () => {
  it('lists every sub page and marks only the current one', () => {
    mocks.pathname = '/settings/notifications'
    render(<SectionLayout label="設定" groups={groups}><p>內容</p></SectionLayout>)

    const nav = screen.getByRole('navigation', { name: '設定' })
    expect(within(nav).getAllByRole('link').map((link) => link.textContent)).toEqual(['設定總覽', '通知偏好', '提醒排程'])
    expect(within(nav).getByRole('link', { name: '通知偏好' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getByRole('link', { name: '設定總覽' })).not.toHaveAttribute('aria-current')
    expect(within(nav).getByRole('link', { name: '提醒排程' })).not.toHaveAttribute('aria-current')
    expect(screen.getByText('內容')).toBeInTheDocument()
  })

  it('keeps a sub page current on its nested routes and the index current only on itself', () => {
    mocks.pathname = '/settings/reminders/new'
    const { rerender } = render(<SectionLayout label="設定" groups={groups}><p>內容</p></SectionLayout>)
    expect(screen.getByRole('link', { name: '提醒排程' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: '設定總覽' })).not.toHaveAttribute('aria-current')

    mocks.pathname = '/settings'
    rerender(<SectionLayout label="設定" groups={groups}><p>內容</p></SectionLayout>)
    expect(screen.getByRole('link', { name: '設定總覽' })).toHaveAttribute('aria-current', 'page')
  })
})
