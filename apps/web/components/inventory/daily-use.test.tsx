import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import zhMessages from '@/messages/zh-TW.json'

import { DailyUse } from './daily-use'

const api = vi.hoisted(() => ({
  getDailyUse: vi.fn(),
  saveDailyUse: vi.fn(),
  removeDailyUse: vi.fn(),
}))
vi.mock('@/lib/api/daily-use', () => api)
vi.mock('@/lib/auth/use-auth', () => ({ useAccessToken: () => 'token' }))

const PLAN = {
  per_day: 2, dose_unit: '粒', unit_amount: 60, remaining: 90, days_left: 45,
  runs_out_on: '2027-02-16', counted_on: '2027-01-02', unfinished: null,
}

function show(item: { quantity: number; unit?: string } = { quantity: 2, unit: '瓶' }, editable = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="zh-TW" messages={zhMessages}>
        <DailyUse item={{ id: 'a', ...item }} editable={editable} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe('DailyUse', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.getDailyUse.mockResolvedValue(null)
    api.saveDailyUse.mockResolvedValue(PLAN)
    api.removeDailyUse.mockResolvedValue(undefined)
  })

  it('一瓶 60 粒、每天 2 粒：留空剩餘量時以全部庫存計算，並顯示預估日期', async () => {
    const user = userEvent.setup()
    show()
    await user.click(await screen.findByRole('button', { name: '估算何時用完' }))
    const perDay = screen.getByLabelText('每天用多少')
    expect(perDay).toHaveFocus()
    await user.keyboard('2')
    expect(perDay).toHaveValue(2)
    await user.type(screen.getByLabelText('1瓶有多少粒'), '60')
    expect(screen.getByText(/共120粒/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '儲存' }))
    expect(api.saveDailyUse).toHaveBeenCalledWith(
      'a', { per_day: 2, dose_unit: '粒', unit_amount: 60, remaining: 120 }, 'token',
    )
    expect(await screen.findByText('約2027/2/16用完（還有45天）')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: '更新用量與剩餘量' })).toHaveFocus())
  })

  it('數量本來就以粒計時不問一瓶幾粒', async () => {
    const user = userEvent.setup()
    show({ quantity: 30, unit: '粒' })
    await user.click(await screen.findByRole('button', { name: '估算何時用完' }))
    expect(screen.queryByLabelText(/有多少粒/)).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('每天用多少'), '1')
    await user.type(screen.getByLabelText('現在大約還剩多少'), '12.5')
    await user.click(screen.getByRole('button', { name: '儲存' }))
    expect(api.saveDailyUse).toHaveBeenCalledWith(
      'a', { per_day: 1, dose_unit: '粒', unit_amount: 1, remaining: 12.5 }, 'token',
    )
  })

  it('來不及在到期前用完時提醒', async () => {
    api.getDailyUse.mockResolvedValue({ ...PLAN, unfinished: { expiry_date: '2027-01-20', amount: 52 } })
    show()
    expect(await screen.findByText('照這個速度，2027/1/20到期時大約還剩52粒')).toBeInTheDocument()
  })

  it('推算已經用完、沒有庫存時各有說明', async () => {
    api.getDailyUse.mockResolvedValue({ ...PLAN, remaining: 0, days_left: 0 })
    const first = show()
    expect(await screen.findByText('依每日用量推算，應該已經用完')).toBeInTheDocument()
    first.unmount()
    show({ quantity: 0, unit: '瓶' })
    expect(await screen.findByText('已經沒有庫存')).toBeInTheDocument()
  })

  it('儲存失敗時保留輸入並說明', async () => {
    api.saveDailyUse.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    show()
    await user.click(await screen.findByRole('button', { name: '估算何時用完' }))
    await user.type(screen.getByLabelText('每天用多少'), '1')
    await user.type(screen.getByLabelText('1瓶有多少粒'), '60')
    await user.click(screen.getByRole('button', { name: '儲存' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByLabelText('1瓶有多少粒')).toHaveValue(60)
  })

  it('可以移除設定', async () => {
    api.getDailyUse.mockResolvedValue(PLAN)
    const user = userEvent.setup()
    show()
    await user.click(await screen.findByRole('button', { name: '更新用量與剩餘量' }))
    await user.click(screen.getByRole('button', { name: '不再估算' }))
    expect(api.removeDailyUse).toHaveBeenCalledWith('a', 'token')
    expect(await screen.findByRole('button', { name: '估算何時用完' })).toBeInTheDocument()
  })

  it('只能看的人看得到估算，但沒有按鈕；沒設定時什麼都不顯示', async () => {
    api.getDailyUse.mockResolvedValue(PLAN)
    const first = show({ quantity: 2, unit: '瓶' }, false)
    expect(await screen.findByTestId('daily-use')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    first.unmount()
    api.getDailyUse.mockResolvedValue(null)
    const { container } = show({ quantity: 2, unit: '瓶' }, false)
    await waitFor(() => expect(api.getDailyUse).toHaveBeenCalledTimes(2))
    expect(container).toBeEmptyDOMElement()
  })
})
