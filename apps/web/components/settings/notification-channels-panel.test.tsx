import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '@/lib/api/channels'
import enMessages from '@/messages/en.json'

import { NotificationChannelsPanel } from './notification-channels-panel'

vi.mock('@/lib/auth/use-auth', () => ({
  useAccessToken: () => 'jwt',
}))

vi.mock('@/lib/hooks/use-profile', () => ({
  useMe: () => ({ data: { email: 'member@example.com', is_admin: false } }),
}))

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

vi.mock('@/lib/api/channels', () => ({
  getChannelStatus: vi.fn(),
  getVapidPublicKey: vi.fn(),
  listWebPushSubscriptions: vi.fn(),
  setLineLink: vi.fn(),
  setTelegramLink: vi.fn(),
  subscribeBrowserWebPush: vi.fn(),
  addWebPushSubscription: vi.fn(),
  removeWebPushSubscription: vi.fn(),
  testChannel: vi.fn(),
  unlinkLine: vi.fn(),
  unlinkTelegram: vi.fn(),
}))

vi.mock('@/lib/api/line-bot', () => ({
  getLineBindingStatus: vi.fn().mockResolvedValue({
    configured: true,
    webhook_configured: false,
    linked: false,
    verified: false,
    bot_basic_id: null,
  }),
  createLineBindingCode: vi.fn(),
}))

const t = enMessages.settings.channels

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <NotificationChannelsPanel />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

const status = {
  email_configured: true,
  line_configured: true,
  telegram_configured: false,
  web_push_configured: true,
  user_line_linked: false,
  user_telegram_linked: true,
  user_web_push_count: 1,
}

describe('NotificationChannelsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.getChannelStatus).mockResolvedValue(status)
    vi.mocked(api.listWebPushSubscriptions).mockResolvedValue([
      {
        id: 'sub_1',
        endpoint: 'https://push.example/subscription-with-a-long-id',
        created_at: '2026-06-19T03:00:00Z',
      },
    ])
    vi.mocked(api.getVapidPublicKey).mockResolvedValue({ public_key: 'BKEY' })
    vi.mocked(api.setLineLink).mockResolvedValue(undefined)
    vi.mocked(api.setTelegramLink).mockResolvedValue(undefined)
    vi.mocked(api.unlinkLine).mockResolvedValue(undefined)
    vi.mocked(api.unlinkTelegram).mockResolvedValue(undefined)
    vi.mocked(api.testChannel).mockResolvedValue({ delivered: true })
    vi.mocked(api.subscribeBrowserWebPush).mockResolvedValue({
      endpoint: 'https://push.example/new',
      p256dh: 'AAA',
      auth: 'BBB',
    })
    vi.mocked(api.addWebPushSubscription).mockResolvedValue({
      id: 'sub_2',
      endpoint: 'https://push.example/new',
      created_at: '2026-06-19T03:05:00Z',
    })
    vi.mocked(api.removeWebPushSubscription).mockResolvedValue(undefined)
  })

  it('lists only the channels this server has set up, one line each', async () => {
    renderPanel()

    expect(await screen.findByRole('heading', { name: 'Email' })).toBeInTheDocument()
    expect(screen.getByText('Sent to member@example.com')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'LINE' })).toBeInTheDocument()
    expect(screen.getByText(t.notLinked)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Browser push' })).toBeInTheDocument()
    expect(screen.getByText('1 browser subscribed')).toBeInTheDocument()
    // 沒設定的管道不佔一列，只在句子裡帶過
    expect(screen.queryByRole('heading', { name: 'Telegram' })).not.toBeInTheDocument()
    expect(screen.getByText('This server is not set up for Telegram, so they are not listed here.')).toBeInTheDocument()
    expect(screen.queryByText(/Server ready|Server missing/)).not.toBeInTheDocument()
  })

  it('shows a single sentence when the server has no optional channel at all', async () => {
    vi.mocked(api.getChannelStatus).mockResolvedValue({
      ...status,
      email_configured: false,
      line_configured: false,
      web_push_configured: false,
    })
    renderPanel()

    expect(await screen.findByText(/This server has no outside notification channels set up/)).toHaveTextContent(
      'Email, Browser push, LINE, Telegram',
    )
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(screen.queryByText(enMessages.settings.channels.intro)).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(api.listWebPushSubscriptions).not.toHaveBeenCalled()
  })

  it('links LINE by user ID and Telegram by chat ID', async () => {
    vi.mocked(api.getChannelStatus).mockResolvedValue({
      ...status,
      telegram_configured: true,
      user_telegram_linked: false,
    })
    renderPanel()

    fireEvent.change(await screen.findByLabelText('LINE user ID'), { target: { value: 'U1234567' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Link' })[0]!)
    await waitFor(() => expect(api.setLineLink).toHaveBeenCalledWith('U1234567', 'jwt'))

    fireEvent.change(screen.getByLabelText('Telegram chat ID'), { target: { value: '98765' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Link' })[1]!)
    await waitFor(() => expect(api.setTelegramLink).toHaveBeenCalledWith('98765', 'jwt'))
  })

  it('asks before unlinking a channel and names it', async () => {
    vi.mocked(api.getChannelStatus).mockResolvedValue({ ...status, telegram_configured: true })
    renderPanel()

    fireEvent.click(await screen.findByRole('button', { name: 'Unlink Telegram' }))
    expect(api.unlinkTelegram).not.toHaveBeenCalled()
    const dialog = screen.getByRole('alertdialog', { name: 'Unlink Telegram?' })
    fireEvent.click(within(dialog).getByRole('button', { name: t.unlink }))
    await waitFor(() => expect(api.unlinkTelegram).toHaveBeenCalledWith('jwt'))
  })

  it('sends test notifications and removes web push subscriptions', async () => {
    renderPanel()

    fireEvent.click(await screen.findByRole('button', { name: 'Send a test to Email' }))
    await waitFor(() => expect(api.testChannel).toHaveBeenCalledWith('email', 'jwt'))

    expect(await screen.findByText('push.example')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: t.webPush.remove }))
    await waitFor(() => expect(api.removeWebPushSubscription).toHaveBeenCalledWith('sub_1', 'jwt'))
  })

  it('registers the current browser for web push', async () => {
    renderPanel()

    fireEvent.click(await screen.findByRole('button', { name: 'Subscribe this browser' }))

    await waitFor(() => {
      expect(api.subscribeBrowserWebPush).toHaveBeenCalledWith('BKEY')
      expect(api.addWebPushSubscription).toHaveBeenCalledWith(
        { endpoint: 'https://push.example/new', p256dh: 'AAA', auth: 'BBB' },
        'jwt',
      )
    })
  })

  it('offers a retry when the status cannot be loaded', async () => {
    vi.mocked(api.getChannelStatus).mockRejectedValue(new Error('boom'))
    renderPanel()

    expect(await screen.findByText(t.loadError)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: enMessages.state.retry })).toBeInTheDocument()
  })
})
