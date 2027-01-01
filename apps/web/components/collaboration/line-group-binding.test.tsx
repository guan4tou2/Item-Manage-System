import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '@/lib/api/line-bot'
import enMessages from '@/messages/en.json'
import zhMessages from '@/messages/zh-TW.json'

import { LineGroupBinding } from './line-group-binding'

vi.mock('@/lib/auth/use-auth', () => ({
  useAccessToken: () => 'jwt',
}))

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

vi.mock('@/lib/api/line-bot', () => ({
  getLineGroupStatus: vi.fn(),
  createLineGroupBindingCode: vi.fn(),
  updateLineGroupSettings: vi.fn(),
  unbindLineGroup: vi.fn(),
}))

const unbound = {
  configured: true,
  webhook_configured: true,
  bot_basic_id: null,
  can_manage: true,
  bound: false,
  line_group_name: null,
  bound_at: null,
  push_mode: null,
  digest_time: null,
  last_digest_on: null,
  last_push_status: null,
  last_pushed_at: null,
}

const bound = {
  ...unbound,
  bound: true,
  line_group_name: 'Family chat',
  bound_at: '2027-01-01T02:00:00Z',
  push_mode: 'daily' as const,
  digest_time: '09:00',
  last_push_status: 'sent' as const,
  last_pushed_at: '2027-01-02T01:00:00Z',
}

function renderSection(locale: 'en' | 'zh-TW' = 'en') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale={locale} messages={locale === 'en' ? enMessages : zhMessages}>
        <LineGroupBinding groupId="g1" />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe('LineGroupBinding', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.getLineGroupStatus).mockResolvedValue(unbound)
  })

  it('explains when the server has no LINE configuration', async () => {
    vi.mocked(api.getLineGroupStatus).mockResolvedValue({ ...unbound, webhook_configured: false })
    renderSection()
    expect(await screen.findByText(/has not finished LINE setup/)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('lets a manager generate a group code with the exact message to send', async () => {
    vi.mocked(api.createLineGroupBindingCode).mockResolvedValue({
      code: 'WXYZ-2345',
      expires_at: new Date(Date.now() + 600000).toISOString(),
    })
    renderSection()
    expect(await screen.findByText(/Everyone in the LINE group sees/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Generate group binding code' }))

    expect(await screen.findByText('WXYZ-2345')).toBeInTheDocument()
    expect(api.createLineGroupBindingCode).toHaveBeenCalledWith('g1', 'jwt')
    expect(screen.getByText('Send this in the LINE group: /綁定 WXYZ-2345')).toBeInTheDocument()
  })

  it('tells non-managers to ask the owner or an admin', async () => {
    vi.mocked(api.getLineGroupStatus).mockResolvedValue({ ...unbound, can_manage: false })
    renderSection()
    expect(await screen.findByText(/Ask the household owner or an admin/)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows the bound group, last push result and saves push settings', async () => {
    vi.mocked(api.getLineGroupStatus).mockResolvedValue(bound)
    vi.mocked(api.updateLineGroupSettings).mockResolvedValue({ ...bound, digest_time: '20:30' })
    renderSection()

    expect(await screen.findByText(/Bound to LINE group "Family chat"/)).toBeInTheDocument()
    expect(screen.getByText(/The latest digest was sent/)).toBeInTheDocument()
    const save = screen.getByRole('button', { name: 'Save settings' })
    expect(save).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Push time (Taipei time)'), {
      target: { value: '20:30' },
    })
    expect(save).toBeEnabled()
    fireEvent.click(save)
    await waitFor(() =>
      expect(api.updateLineGroupSettings).toHaveBeenCalledWith(
        'g1',
        { push_mode: 'daily', digest_time: '20:30' },
        'jwt',
      ),
    )
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Push settings updated.'))
  })

  it('unbinds only after confirmation', async () => {
    const user = userEvent.setup()
    vi.mocked(api.getLineGroupStatus).mockResolvedValue(bound)
    vi.mocked(api.unbindLineGroup).mockResolvedValue(undefined)
    renderSection()

    await user.click(await screen.findByRole('button', { name: 'Unbind' }))
    expect(api.unbindLineGroup).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('stop receiving digests')

    vi.mocked(api.getLineGroupStatus).mockResolvedValue(unbound)
    await user.click(screen.getByRole('button', { name: 'Unbind' }))
    await waitFor(() => expect(api.unbindLineGroup).toHaveBeenCalledWith('g1', 'jwt'))
    expect(await screen.findByRole('button', { name: 'Generate group binding code' })).toBeInTheDocument()
  })

  it('shows members a read-only summary', async () => {
    vi.mocked(api.getLineGroupStatus).mockResolvedValue({ ...bound, can_manage: false })
    renderSection()
    expect(await screen.findByText('Digest push: Daily 09:00')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('offers a retry when loading fails', async () => {
    vi.mocked(api.getLineGroupStatus).mockRejectedValueOnce(new Error('offline'))
    renderSection()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('button', { name: 'Generate group binding code' })).toBeInTheDocument()
  })

  it('reports a failed save', async () => {
    vi.mocked(api.getLineGroupStatus).mockResolvedValue(bound)
    vi.mocked(api.updateLineGroupSettings).mockRejectedValue(new Error('boom'))
    renderSection()
    fireEvent.change(await screen.findByLabelText('Push time (Taipei time)'), {
      target: { value: '07:15' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByLabelText('Push time (Taipei time)')).toHaveValue('07:15')
  })

  it('renders Traditional Chinese copy', async () => {
    renderSection('zh-TW')
    expect(await screen.findByRole('button', { name: '產生群組綁定碼' })).toBeInTheDocument()
  })
})
