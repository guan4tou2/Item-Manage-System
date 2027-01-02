'use client'

import { useState } from 'react'
import type { ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocale, useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { QueryBlock } from '@/components/common/block-state'
import { ConfirmAction } from '@/components/settings/confirm-action'
import { TextField } from '@/components/settings/form-field'
import { LineBindingCode } from '@/components/settings/line-binding-code'
import { Button } from '@/components/ui/button'
import {
  addWebPushSubscription,
  getChannelStatus,
  getVapidPublicKey,
  listWebPushSubscriptions,
  removeWebPushSubscription,
  setLineLink,
  setTelegramLink,
  subscribeBrowserWebPush,
  testChannel,
  unlinkLine,
  unlinkTelegram,
  type NotificationChannel,
} from '@/lib/api/channels'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useAccessToken } from '@/lib/auth/use-auth'
import { formatDateTime } from '@/lib/format/date'
import { useMe } from '@/lib/hooks/use-profile'

/** 一個管道一列：名稱、一句狀態、操作；需要填資料時才在下方展開。 */
function ChannelRow({
  title,
  status,
  actions,
  children,
}: {
  title: string
  status: ReactNode
  actions?: ReactNode
  children?: ReactNode
}) {
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{status}</p>
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children ? <div className="mt-3 max-w-md space-y-3">{children}</div> : null}
    </li>
  )
}

function endpointHost(endpoint: string) {
  try {
    return new URL(endpoint).host
  } catch {
    return endpoint
  }
}

/**
 * 通知管道（選用）。只列出這台伺服器已設定的管道；沒設定的用一句話帶過，
 * 不顯示使用者無法完成的步驟。站內通知不需要設定，不列在這裡。
 */
export function NotificationChannelsPanel() {
  const t = useTranslations('settings.channels')
  const locale = useLocale()
  const token = useAccessToken()
  const me = useMe()
  const describe = useApiErrorMessage()
  const queryClient = useQueryClient()
  const [lineUserId, setLineUserId] = useState('')
  const [telegramChatId, setTelegramChatId] = useState('')

  const status = useQuery({
    queryKey: ['channels', 'status'],
    queryFn: () => getChannelStatus(token),
    enabled: token !== null,
  })

  const subscriptions = useQuery({
    queryKey: ['channels', 'web-push', 'subscriptions'],
    queryFn: () => listWebPushSubscriptions(token),
    enabled: token !== null && status.data?.web_push_configured === true,
  })

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['channels'] })
    queryClient.invalidateQueries({ queryKey: ['notification-preferences'] })
  }
  const failed = (fallback: string) => (error: unknown) => toast.error(describe(error, fallback))

  const lineLink = useMutation({
    mutationFn: () => setLineLink(lineUserId.trim(), token),
    onSuccess: () => {
      setLineUserId('')
      toast.success(t('toast.saved'))
      refresh()
    },
    onError: failed(t('toast.saveFailed')),
  })

  const lineUnlink = useMutation({
    mutationFn: () => unlinkLine(token),
    onSuccess: () => {
      toast.success(t('toast.unlinked'))
      refresh()
    },
    onError: failed(t('toast.unlinkFailed')),
  })

  const telegramLink = useMutation({
    mutationFn: () => setTelegramLink(telegramChatId.trim(), token),
    onSuccess: () => {
      setTelegramChatId('')
      toast.success(t('toast.saved'))
      refresh()
    },
    onError: failed(t('toast.saveFailed')),
  })

  const telegramUnlink = useMutation({
    mutationFn: () => unlinkTelegram(token),
    onSuccess: () => {
      toast.success(t('toast.unlinked'))
      refresh()
    },
    onError: failed(t('toast.unlinkFailed')),
  })

  const sendTest = useMutation({
    mutationFn: (channel: NotificationChannel) => testChannel(channel, token),
    onSuccess: (result) => {
      if (result.delivered) toast.success(t('toast.testDelivered'))
      else toast.error(t('toast.testFailed'))
    },
    onError: failed(t('toast.testFailed')),
  })

  const subscribePush = useMutation({
    mutationFn: async () => {
      const key = await getVapidPublicKey()
      const body = await subscribeBrowserWebPush(key.public_key)
      return addWebPushSubscription(body, token)
    },
    onSuccess: () => {
      toast.success(t('toast.subscribed'))
      refresh()
    },
    onError: failed(t('toast.subscribeFailed')),
  })

  const removePush = useMutation({
    mutationFn: (id: string) => removeWebPushSubscription(id, token),
    onSuccess: () => {
      toast.success(t('toast.removed'))
      refresh()
    },
    onError: failed(t('toast.unlinkFailed')),
  })

  const testButton = (channel: NotificationChannel, name: string) => (
    <Button
      variant="outline"
      size="sm"
      aria-label={t('testChannel', { channel: name })}
      disabled={sendTest.isPending}
      onClick={() => sendTest.mutate(channel)}
    >
      {t('test')}
    </Button>
  )
  const unlinkButton = (name: string, pending: boolean, onConfirm: () => void) => (
    <ConfirmAction
      trigger={
        <Button variant="ghost" size="sm" aria-label={t('unlinkChannel', { channel: name })} disabled={pending}>
          {t('unlink')}
        </Button>
      }
      title={t('unlinkTitle', { channel: name })}
      body={t('unlinkBody', { channel: name })}
      confirmLabel={t('unlink')}
      cancelLabel={t('cancel')}
      onConfirm={onConfirm}
    />
  )

  return (
    <QueryBlock query={status} loadingRows={3} errorMessage={t('loadError')}>
      {(data) => {
        const webPushCount = data.user_web_push_count ?? 0
        const missing = [
          data.email_configured ? null : t('email.title'),
          data.web_push_configured ? null : t('webPush.title'),
          data.line_configured ? null : t('line.title'),
          data.telegram_configured ? null : t('telegram.title'),
        ].filter((name): name is string => name !== null)
        const anyConfigured = missing.length < 4

        return (
          <div className="max-w-3xl space-y-4">
            {anyConfigured ? <p className="max-w-measure text-sm text-muted-foreground">{t('intro')}</p> : null}

            {anyConfigured ? (
              <ul role="list" className="divide-y border-y">
                {data.email_configured ? (
                  <ChannelRow
                    title={t('email.title')}
                    status={me.data?.email ? t('email.status', { email: me.data.email }) : t('email.description')}
                    actions={testButton('email', t('email.title'))}
                  />
                ) : null}

                {data.web_push_configured ? (
                  <ChannelRow
                    title={t('webPush.title')}
                    status={t('webPush.description', { count: webPushCount })}
                    actions={
                      <>
                        {webPushCount > 0 ? testButton('web_push', t('webPush.title')) : null}
                        <Button
                          size="sm"
                          variant={webPushCount > 0 ? 'outline' : 'default'}
                          aria-busy={subscribePush.isPending}
                          disabled={subscribePush.isPending}
                          onClick={() => subscribePush.mutate()}
                        >
                          {t('webPush.subscribe')}
                        </Button>
                      </>
                    }
                  >
                    {(subscriptions.data ?? []).length > 0 ? (
                      <ul role="list" aria-label={t('webPush.subscriptions')} className="divide-y border-y">
                        {subscriptions.data?.map((subscription) => (
                          <li key={subscription.id} className="flex items-center justify-between gap-3 py-2">
                            <div className="min-w-0">
                              <p className="text-sm [overflow-wrap:anywhere]">{endpointHost(subscription.endpoint)}</p>
                              <p className="text-xs tabular-nums text-muted-foreground">
                                {t('webPush.createdAt', { date: formatDateTime(subscription.created_at, locale) })}
                              </p>
                            </div>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={removePush.isPending}
                              onClick={() => removePush.mutate(subscription.id)}
                            >
                              {t('webPush.remove')}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </ChannelRow>
                ) : null}

                {data.line_configured ? (
                  <ChannelRow
                    title={t('line.title')}
                    status={data.user_line_linked ? t('linked') : t('notLinked')}
                    actions={
                      data.user_line_linked ? (
                        <>
                          {testButton('line', t('line.title'))}
                          {unlinkButton(t('line.title'), lineUnlink.isPending, () => lineUnlink.mutate())}
                        </>
                      ) : null
                    }
                  >
                    <LineBindingCode
                      manualEntry={
                        <form method="post"
                          className="flex flex-wrap items-end gap-2"
                          onSubmit={(event) => {
                            event.preventDefault()
                            if (lineUserId.trim() && !lineLink.isPending) lineLink.mutate()
                          }}
                        >
                          <div className="min-w-0 flex-1">
                            <TextField
                              id="line-user-id"
                              label={t('line.userIdLabel')}
                              autoComplete="off"
                              spellCheck={false}
                              className="font-mono"
                              value={lineUserId}
                              onChange={(event) => setLineUserId(event.target.value)}
                            />
                          </div>
                          <Button type="submit" variant="outline" disabled={!lineUserId.trim() || lineLink.isPending}>
                            {t('line.save')}
                          </Button>
                        </form>
                      }
                    />
                  </ChannelRow>
                ) : null}

                {data.telegram_configured ? (
                  <ChannelRow
                    title={t('telegram.title')}
                    status={data.user_telegram_linked ? t('linked') : t('notLinked')}
                    actions={
                      data.user_telegram_linked ? (
                        <>
                          {testButton('telegram', t('telegram.title'))}
                          {unlinkButton(t('telegram.title'), telegramUnlink.isPending, () => telegramUnlink.mutate())}
                        </>
                      ) : null
                    }
                  >
                    {data.user_telegram_linked ? null : (
                      <form method="post"
                        className="flex flex-wrap items-end gap-2"
                        onSubmit={(event) => {
                          event.preventDefault()
                          if (telegramChatId.trim() && !telegramLink.isPending) telegramLink.mutate()
                        }}
                      >
                        <div className="min-w-0 flex-1">
                          <TextField
                            id="telegram-chat-id"
                            label={t('telegram.chatIdLabel')}
                            inputMode="numeric"
                            autoComplete="off"
                            className="font-mono"
                            value={telegramChatId}
                            onChange={(event) => setTelegramChatId(event.target.value)}
                          />
                        </div>
                        <Button type="submit" variant="outline" disabled={!telegramChatId.trim() || telegramLink.isPending}>
                          {t('telegram.save')}
                        </Button>
                      </form>
                    )}
                  </ChannelRow>
                ) : null}
              </ul>
            ) : null}

            {missing.length > 0 ? (
              <p className="max-w-measure text-sm text-muted-foreground">
                {t(anyConfigured ? 'notConfigured' : 'noneConfigured', { channels: missing.join(t('listSeparator')) })}
              </p>
            ) : null}
          </div>
        )
      }}
    </QueryBlock>
  )
}
