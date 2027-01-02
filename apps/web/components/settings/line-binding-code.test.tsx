import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '@/lib/api/line-bot'
import enMessages from '@/messages/en.json'
import zhMessages from '@/messages/zh-TW.json'

import { LineBindingCode } from './line-binding-code'

vi.mock('@/lib/auth/use-auth', () => ({
  useAccessToken: () => 'jwt',
}))

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

vi.mock('@/lib/api/line-bot', () => ({
  getLineBindingStatus: vi.fn(),
  createLineBindingCode: vi.fn(),
}))

const base = {
  configured: true,
  webhook_configured: true,
  linked: false,
  verified: false,
  bot_basic_id: null,
}

function renderSection(locale: 'en' | 'zh-TW' = 'en') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale={locale} messages={locale === 'en' ? enMessages : zhMessages}>
        <LineBindingCode manualEntry={<p>manual entry</p>} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

function inTenMinutes() {
  return new Date(Date.now() + 10 * 60 * 1000).toISOString()
}

describe('LineBindingCode', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.getLineBindingStatus).mockResolvedValue(base)
  })

  it('shows only the manual entry when the server has no webhook, without explaining server setup', async () => {
    vi.mocked(api.getLineBindingStatus).mockResolvedValue({ ...base, webhook_configured: false })
    const { container } = renderSection()
    expect(await screen.findByText('manual entry')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Generate binding code' })).not.toBeInTheDocument()
    expect(container.textContent).not.toMatch(/webhook/i)
    expect(container.querySelector('details')).toBeNull()
  })

  it('tucks the manual entry away when binding codes are available', async () => {
    const { container } = renderSection()
    await screen.findByRole('button', { name: 'Generate binding code' })
    expect(container.querySelector('details')).toHaveTextContent('Link with a user ID instead')
    expect(container.querySelector('details')).toHaveTextContent('manual entry')
  })

  it('generates a code and shows how to send it', async () => {
    vi.mocked(api.createLineBindingCode).mockResolvedValue({
      code: 'ABCD-EFGH',
      expires_at: inTenMinutes(),
    })
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: 'Generate binding code' }))

    expect(await screen.findByText('ABCD-EFGH')).toBeInTheDocument()
    expect(api.createLineBindingCode).toHaveBeenCalledWith('jwt')
    expect(screen.getByText(/one-to-one chat only, not a group/)).toBeInTheDocument()
    expect(screen.getByText(/single use/)).toBeInTheDocument()
    expect(screen.getByText(/Waiting for LINE to receive the code/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Generate again' })).toBeInTheDocument()
  })

  it('copies the code to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    vi.mocked(api.createLineBindingCode).mockResolvedValue({
      code: 'ABCD-EFGH',
      expires_at: inTenMinutes(),
    })
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: 'Generate binding code' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Copy' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('ABCD-EFGH'))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
  })

  it('hides the code once LINE confirms the link', async () => {
    vi.mocked(api.createLineBindingCode).mockImplementation(async () => {
      // LINE 端完成綁定後，下一次狀態查詢回報已驗證。
      vi.mocked(api.getLineBindingStatus).mockResolvedValue({
        ...base,
        linked: true,
        verified: true,
      })
      return { code: 'ABCD-EFGH', expires_at: inTenMinutes() }
    })
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: 'Generate binding code' }))
    expect(await screen.findByText('ABCD-EFGH')).toBeInTheDocument()

    await waitFor(
      () => expect(screen.getByText(/Verified with a binding code/)).toBeInTheDocument(),
      { timeout: 8000 },
    )
    expect(screen.queryByText('ABCD-EFGH')).not.toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledWith('LINE account linked')
  }, 12000)

  it('flags a manually entered, unverified link', async () => {
    vi.mocked(api.getLineBindingStatus).mockResolvedValue({ ...base, linked: true })
    renderSection()
    expect(await screen.findByText(/not verified and cannot use group commands/)).toBeInTheDocument()
  })

  it('links to the official account when its basic ID is configured', async () => {
    vi.mocked(api.getLineBindingStatus).mockResolvedValue({ ...base, bot_basic_id: '@123abcde' })
    renderSection()
    const link = await screen.findByRole('link', { name: '@123abcde' })
    expect(link).toHaveAttribute('href', 'https://line.me/R/ti/p/%40123abcde')
  })

  it('reports a failed generation and keeps the button usable', async () => {
    vi.mocked(api.createLineBindingCode).mockRejectedValue(new Error('boom'))
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: 'Generate binding code' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: 'Generate binding code' })).toBeEnabled()
  })

  it('offers a retry when the status cannot be loaded', async () => {
    vi.mocked(api.getLineBindingStatus).mockRejectedValueOnce(new Error('offline'))
    renderSection()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('button', { name: 'Generate binding code' })).toBeInTheDocument()
  })

  it('renders Traditional Chinese copy', async () => {
    renderSection('zh-TW')
    expect(await screen.findByRole('button', { name: '產生綁定碼' })).toBeInTheDocument()
  })
})
