import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import zhMessages from '@/messages/zh-TW.json'

import { DailyUse } from './daily-use'

const api = vi.hoisted(() => ({
  getDailyUse: vi.fn(),
  saveDailyUse: vi.fn(),
  removeDailyUse: vi.fn(),
  listDailyUseNames: vi.fn(),
}))
const stock = vi.hoisted(() => ({ adjustInventory: vi.fn(), undoAdjustment: vi.fn() }))
vi.mock('@/lib/api/inventory', () => stock)
vi.mock('@/lib/api/daily-use', () => api)
vi.mock('@/lib/auth/use-auth', () => ({ useAccessToken: () => 'token' }))

const PLAN = {
  per_day: 2, dose_unit: '粒', unit_amount: 60, remaining: 90, days_left: 45,
  runs_out_on: '2027-02-16', counted_on: '2027-01-02', unfinished: null,
  people: [], spares: null, first_out: null,
}
const person = (id: string, name: string, extra = {}) => ({
  id, name, per_day: 1, remaining: 60, days_left: 60, runs_out_on: '2027-03-03',
  previous_finished: false, can_open: true, ...extra,
})
const FAMILY = {
  ...PLAN, per_day: 3, remaining: 180, days_left: 60, runs_out_on: '2027-03-03', spares: 1, first_out: '爸爸',
  people: [person('p1', '爸爸', { per_day: 2, days_left: 30, runs_out_on: '2027-02-01' }), person('p2', '媽媽')],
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
    api.listDailyUseNames.mockResolvedValue(['阿公'])
    stock.adjustInventory.mockResolvedValue({ id: 'm1', quantity: 2, delta: -1 })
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

  it('一人一瓶：分別填寫，沒分給人的算備用', async () => {
    const user = userEvent.setup()
    api.saveDailyUse.mockResolvedValue(FAMILY)
    show({ quantity: 3, unit: '瓶' })
    await user.click(await screen.findByRole('button', { name: '估算何時用完' }))
    await user.click(screen.getByRole('radio', { name: '每個人各用一瓶' }))
    await user.type(screen.getByLabelText('1瓶有多少粒'), '60')
    await user.type(screen.getByLabelText('誰在用'), '爸爸')
    await user.type(screen.getByLabelText('每天用多少'), '2')
    await user.click(screen.getByRole('button', { name: '加一個人' }))
    const mom = within(screen.getByRole('group', { name: '第2個人' }))
    expect(mom.getByLabelText('誰在用')).toHaveFocus()
    await user.keyboard('媽媽')
    await user.type(mom.getByLabelText('每天用多少'), '1')
    await user.type(mom.getByLabelText('這瓶還剩多少'), '40')
    expect(screen.getByRole('status')).toHaveTextContent('沒分給人的算備用：1瓶')
    await user.click(screen.getByRole('button', { name: '儲存' }))
    expect(api.saveDailyUse).toHaveBeenCalledWith('a', {
      dose_unit: '粒', unit_amount: 60,
      people: [{ name: '爸爸', per_day: 2, remaining: 60 }, { name: '媽媽', per_day: 1, remaining: 40 }],
    }, 'token')
    expect(await screen.findByText('約2027/3/3前要補貨（還有60天）')).toBeInTheDocument()
  })

  it('手上有的人不能比庫存多', async () => {
    const user = userEvent.setup()
    show({ quantity: 1, unit: '瓶' })
    await user.click(await screen.findByRole('button', { name: '估算何時用完' }))
    await user.click(screen.getByRole('radio', { name: '每個人各用一瓶' }))
    await user.type(screen.getByLabelText('1瓶有多少粒'), '60')
    await user.click(screen.getByRole('button', { name: '加一個人' }))
    for (const [index, name] of ['甲', '乙'].entries()) {
      await user.type(screen.getAllByLabelText('誰在用')[index]!, name)
      await user.type(screen.getAllByLabelText('每天用多少')[index]!, '1')
    }
    expect(screen.getByRole('status')).toHaveTextContent('目前只有1瓶')
    await user.click(screen.getByRole('button', { name: '儲存' }))
    expect(api.saveDailyUse).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '移除乙' }))
    await user.click(screen.getByRole('button', { name: '儲存' }))
    expect(api.saveDailyUse).toHaveBeenCalledTimes(1)
  })

  it('開新的一瓶按一下就記錄，沒有備用的人沒有按鈕', async () => {
    const user = userEvent.setup()
    api.getDailyUse.mockResolvedValue({ ...FAMILY, people: [
      FAMILY.people[0], { ...FAMILY.people[1], can_open: false, days_left: 0, remaining: 0 },
    ] })
    show({ quantity: 3, unit: '瓶' })
    await user.click(await screen.findByRole('button', { name: '替爸爸開新的一瓶' }))
    expect(stock.adjustInventory).toHaveBeenCalledWith(
      'a', { request_id: expect.any(String), reason: 'use', daily_use_person_id: 'p1' }, 'token',
    )
    expect(screen.queryByRole('button', { name: '替媽媽開新的一瓶' })).not.toBeInTheDocument()
    expect(screen.getByText('應該已經用完')).toBeInTheDocument()
  })

  it('開新的一瓶失敗時說明原因，再按一次用同一個編號', async () => {
    const user = userEvent.setup()
    api.getDailyUse.mockResolvedValue(FAMILY)
    stock.adjustInventory.mockRejectedValueOnce(new Error('boom'))
    show({ quantity: 3, unit: '瓶' })
    const open = await screen.findByRole('button', { name: '替爸爸開新的一瓶' })
    await user.click(open)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await user.click(open)
    const [first, second] = stock.adjustInventory.mock.calls
    expect(second![1].request_id).toBe(first![1].request_id)
  })
})
