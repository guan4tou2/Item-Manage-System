import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import enMessages from '@/messages/en.json'

import { MobileBar } from './mobile-bar'

const navMocks = vi.hoisted(() => ({ pathname: '/items' }))
vi.mock('next/navigation', () => ({ usePathname: () => navMocks.pathname }))

const Provider = ({ children }: { children: React.ReactNode }) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    {children}
  </NextIntlClientProvider>
)

beforeEach(() => {
  navMocks.pathname = '/items'
})

describe('MobileBar', () => {
  it('renders a mobile-only link to the scan page with an accessible name', () => {
    render(<MobileBar />, { wrapper: Provider })

    const link = screen.getByRole('link', { name: 'Scan barcode' })
    expect(link).toHaveAttribute('href', '/scan')
    const nav = screen.getByRole('navigation')
    expect(nav.className).toContain('lg:hidden')
    expect(nav.className).toContain('safe-area-inset-bottom')
    expect(screen.getAllByRole('link')).toHaveLength(5)
  })

  it('marks the current destination even on nested routes', () => {
    navMocks.pathname = '/items/example'
    render(<MobileBar />, { wrapper: Provider })
    expect(screen.getByRole('link', { name: 'Items' })).toHaveAttribute('aria-current', 'page')
  })
})
