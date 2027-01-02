import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { expect, it, vi } from 'vitest'

import zhMessages from '@/messages/zh-TW.json'

import { UnplacedRow } from './unplaced-row'

const items = vi.hoisted(() => vi.fn())
vi.mock('@/lib/hooks/use-items', () => ({ useItems: items }))

const show = () =>
  render(
    <NextIntlClientProvider locale="zh-TW" messages={zhMessages}>
      <UnplacedRow />
    </NextIntlClientProvider>,
  )

it('有物品沒選位置時連到篩選好的清單，沒有時不出現', () => {
  items.mockReturnValue({ data: { total: 3 } })
  const view = show()
  expect(screen.getByRole('link', { name: /3件物品還沒選位置/ })).toHaveAttribute('href', '/items?unplaced=true')
  view.unmount()
  items.mockReturnValue({ data: undefined })
  expect(show().container).toBeEmptyDOMElement()
})
