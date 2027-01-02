'use client'

import { useEffect, useMemo, useState } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Clock3, XCircle } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { BlockEmpty, BlockError, BlockLoading } from '@/components/common/block-state'
import { ConfirmAction } from '@/components/settings/confirm-action'
import { PasswordField, TextField } from '@/components/settings/form-field'
import { SettingsSection } from '@/components/settings/settings-page-shell'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { getApiErrorMessages } from '@/lib/api/client'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import {
  WEBHOOK_EVENTS,
  createWebhook,
  deleteWebhook,
  getWebhookDeliveryStats,
  listWebhookDeliveries,
  listWebhooks,
  processDueWebhookRetries,
  retryWebhookDelivery,
  updateWebhook,
  type ProcessRetriesResult,
  type WebhookDeliveryRead,
  type WebhookDeliveryStatus,
  type WebhookEvent,
  type WebhookRead,
} from '@/lib/api/webhooks'
import { useAccessToken } from '@/lib/auth/use-auth'
import { formatDateTime } from '@/lib/format/date'
import { cn } from '@/lib/utils'

const DEFAULT_EVENTS: WebhookEvent[] = ['item.created', 'item.updated']

const DELIVERY_PAGE_SIZE = 20

type DeliveryFilter = 'all' | WebhookDeliveryStatus

const DELIVERY_FILTERS: { value: DeliveryFilter; labelKey: string }[] = [
  { value: 'all', labelKey: 'settings.webhooks.filter.all' },
  { value: 'success', labelKey: 'settings.webhooks.filter.success' },
  { value: 'failed', labelKey: 'settings.webhooks.filter.failed' },
  { value: 'pending', labelKey: 'settings.webhooks.filter.pending' },
]

const th = 'py-2 pr-4 text-left font-medium text-muted-foreground'

function isSuccess(status: number | null) {
  return status !== null && status >= 200 && status < 300
}

function statusLabel(t: ReturnType<typeof useTranslations>, status: number | null) {
  if (status === null) return t('settings.webhooks.status.network')
  if (isSuccess(status)) return t('settings.webhooks.status.success', { status })
  return t('settings.webhooks.status.failed', { status })
}

function eventLabel(t: ReturnType<typeof useTranslations>, event: string) {
  if (event === 'item.created' || event === 'item.updated' || event === 'item.deleted') {
    return t(`settings.webhooks.events.${event}`)
  }
  if (event === 'inventory.low') return t('living.lowEvent')
  return event
}

/** 接收網址目前的狀況：一行文字，只有「需處理」用警示色。 */
function WebhookState({ webhook }: { webhook: WebhookRead }) {
  const t = useTranslations()
  if (!webhook.is_active) return <span className="text-muted-foreground">{t('settings.webhooks.inactive')}</span>
  if (isSuccess(webhook.last_status)) return <span>{t('settings.webhooks.healthy')}</span>
  if (webhook.last_status !== null) {
    return <span className="font-medium text-destructive">{t('settings.webhooks.needsAttention')}</span>
  }
  return <span className="text-muted-foreground">{t('settings.webhooks.waiting')}</span>
}

function DeliveryStatus({ delivery }: { delivery: WebhookDeliveryRead }) {
  const t = useTranslations()
  const ok = isSuccess(delivery.status_code)
  const Icon = ok ? CheckCircle2 : delivery.status_code === null ? Clock3 : XCircle
  return (
    <span
      className={cn(
        'inline-flex items-center gap-2 font-medium tabular-nums',
        ok ? 'text-success' : delivery.status_code === null ? 'text-warning' : 'text-destructive',
      )}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {statusLabel(t, delivery.status_code)}
    </span>
  )
}

function DeliveryActions({
  delivery,
  open,
  onToggle,
  retryPending,
  onRetry,
}: {
  delivery: WebhookDeliveryRead
  open: boolean
  onToggle: () => void
  retryPending: boolean
  onRetry: () => void
}) {
  const t = useTranslations()
  return (
    <>
      {delivery.response_excerpt ? (
        <Button variant="ghost" size="sm" aria-expanded={open} onClick={onToggle}>
          {open ? t('settings.webhooks.excerptHide') : t('settings.webhooks.excerptShow')}
        </Button>
      ) : null}
      {!isSuccess(delivery.status_code) ? (
        <Button variant="outline" size="sm" onClick={onRetry} disabled={retryPending} aria-busy={retryPending}>
          {t('settings.webhooks.retryNow')}
        </Button>
      ) : null}
    </>
  )
}

const excerptClass = 'max-h-24 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs text-muted-foreground'

type DeliveryProps = { delivery: WebhookDeliveryRead; retryPending: boolean; onRetry: () => void }

function DeliveryTableRow({ delivery, retryPending, onRetry }: DeliveryProps) {
  const t = useTranslations()
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  return (
    <>
      <tr className="border-b">
        <td className="whitespace-nowrap py-2 pr-4 tabular-nums text-muted-foreground">
          {formatDateTime(delivery.created_at, locale)}
        </td>
        <td className="py-2 pr-4">{eventLabel(t, delivery.event)}</td>
        <td className="py-2 pr-4">
          <DeliveryStatus delivery={delivery} />
        </td>
        <td className="py-2 pr-4 tabular-nums">{t('settings.webhooks.attempt', { attempt: delivery.attempt })}</td>
        <td className="whitespace-nowrap py-2 pr-4 tabular-nums text-muted-foreground">
          {delivery.next_retry_at ? formatDateTime(delivery.next_retry_at, locale) : null}
        </td>
        <td className="py-1">
          <div className="flex justify-end gap-2">
            <DeliveryActions
              delivery={delivery}
              open={open}
              onToggle={() => setOpen((value) => !value)}
              retryPending={retryPending}
              onRetry={onRetry}
            />
          </div>
        </td>
      </tr>
      {open && delivery.response_excerpt ? (
        <tr className="border-b">
          <td colSpan={6} className="pb-2">
            <pre data-testid="delivery-excerpt" className={excerptClass}>
              {delivery.response_excerpt}
            </pre>
          </td>
        </tr>
      ) : null}
    </>
  )
}

function DeliveryListRow({ delivery, retryPending, onRetry }: DeliveryProps) {
  const t = useTranslations()
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  return (
    <li className="space-y-1 py-3 text-sm">
      <p className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <DeliveryStatus delivery={delivery} />
        <span className="text-xs tabular-nums text-muted-foreground">{formatDateTime(delivery.created_at, locale)}</span>
      </p>
      <p>
        {eventLabel(t, delivery.event)}
        <span className="text-muted-foreground"> · </span>
        <span className="text-muted-foreground">{t('settings.webhooks.attempt', { attempt: delivery.attempt })}</span>
      </p>
      {delivery.next_retry_at ? (
        <p className="text-xs tabular-nums text-muted-foreground">
          <span>{t('settings.webhooks.retryScheduled')}</span> ·{' '}
          <span>{t('settings.webhooks.nextRetryAt', { date: formatDateTime(delivery.next_retry_at, locale) })}</span>
        </p>
      ) : null}
      {open && delivery.response_excerpt ? (
        <pre data-testid="delivery-excerpt" className={excerptClass}>
          {delivery.response_excerpt}
        </pre>
      ) : null}
      <div className="flex flex-wrap gap-2 empty:hidden">
        <DeliveryActions
          delivery={delivery}
          open={open}
          onToggle={() => setOpen((value) => !value)}
          retryPending={retryPending}
          onRetry={onRetry}
        />
      </div>
    </li>
  )
}

/**
 * Webhook：建立接收網址、暫停或刪除、看傳送紀錄並重送失敗的通知。
 * 刪除無法復原，先確認並寫出名稱；開關立即生效。
 */
export function WebhookPanel() {
  const t = useTranslations()
  const fieldError = useTranslations('errors.field')
  const locale = useLocale()
  const token = useAccessToken()
  const describe = useApiErrorMessage()
  const when = (value: string | null) => (value ? formatDateTime(value, locale) : t('settings.webhooks.never'))
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState('')
  const [events, setEvents] = useState<WebhookEvent[]>(DEFAULT_EVENTS)
  const [errors, setErrors] = useState<{ name?: string; url?: string; events?: string; form?: string }>({})
  const [processResult, setProcessResult] = useState<ProcessRetriesResult | null>(null)
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryFilter>('all')

  const webhooksQuery = useQuery({
    queryKey: ['webhooks'],
    queryFn: () => listWebhooks(token),
    enabled: token !== null,
  })

  const webhooks = useMemo(() => webhooksQuery.data ?? [], [webhooksQuery.data])
  const selectedWebhook = webhooks.find((webhook) => webhook.id === selectedId) ?? null

  useEffect(() => {
    if (webhooks.length === 0) {
      setSelectedId(null)
      return
    }
    if (!selectedId || !webhooks.some((webhook) => webhook.id === selectedId)) {
      setSelectedId(webhooks[0]?.id ?? null)
    }
  }, [selectedId, webhooks])

  useEffect(() => {
    setDeliveryFilter('all')
  }, [selectedId])

  const deliveriesQuery = useInfiniteQuery({
    queryKey: ['webhooks', selectedId, 'deliveries', deliveryFilter],
    queryFn: ({ pageParam }) =>
      listWebhookDeliveries(
        selectedId!,
        {
          limit: DELIVERY_PAGE_SIZE,
          offset: pageParam,
          ...(deliveryFilter !== 'all' ? { status: deliveryFilter } : {}),
        },
        token,
      ),
    initialPageParam: 0,
    getNextPageParam: (lastPage, pages) =>
      lastPage.length === DELIVERY_PAGE_SIZE
        ? pages.length * DELIVERY_PAGE_SIZE
        : undefined,
    enabled: token !== null && selectedId !== null,
  })

  const deliveries = useMemo(
    () => deliveriesQuery.data?.pages.flat() ?? [],
    [deliveriesQuery.data],
  )

  const statsQuery = useQuery({
    queryKey: ['webhooks', selectedId, 'deliveries', 'stats'],
    queryFn: () => getWebhookDeliveryStats(selectedId!, token),
    enabled: token !== null && selectedId !== null,
  })

  const deliveryStats = statsQuery.data

  const create = useMutation({
    mutationFn: () =>
      createWebhook(
        {
          name: name.trim(),
          url: url.trim(),
          secret: secret.trim() ? secret.trim() : null,
          events,
        },
        token,
      ),
    onSuccess: (webhook) => {
      setName('')
      setUrl('')
      setSecret('')
      setEvents(DEFAULT_EVENTS)
      setSelectedId(webhook.id)
      queryClient.invalidateQueries({ queryKey: ['webhooks'] })
      toast.success(t('settings.webhooks.createdToast', { name: webhook.name }))
    },
    onError: (error) => {
      if (getApiErrorMessages(error).some((m) => m.includes('webhook_url_not_allowed'))) {
        setErrors({ url: t('settings.webhooks.urlNotAllowed') })
        document.getElementById('webhook-url')?.focus()
      } else {
        setErrors({ form: describe(error, t('settings.webhooks.tryAgain')) })
      }
    },
  })

  const toggleActive = useMutation({
    mutationFn: (webhook: WebhookRead) =>
      updateWebhook(webhook.id, { is_active: !webhook.is_active }, token),
    onSuccess: (webhook) => {
      setSelectedId(webhook.id)
      queryClient.invalidateQueries({ queryKey: ['webhooks'] })
    },
    onError: (error) => toast.error(describe(error, t('settings.webhooks.toggleFailed'))),
  })

  const remove = useMutation({
    mutationFn: (webhook: WebhookRead) => deleteWebhook(webhook.id, token),
    onSuccess: (_, webhook) => {
      if (selectedId === webhook.id) setSelectedId(null)
      // 先把它從清單快取拿掉並丟掉它的傳送紀錄，再重新抓清單；
      // 否則清單還沒更新時會再選到它，對已刪除的 id 多問一次而得到 404
      queryClient.setQueryData<WebhookRead[]>(['webhooks'], (rows) => rows?.filter((row) => row.id !== webhook.id))
      queryClient.removeQueries({ queryKey: ['webhooks', webhook.id] })
      queryClient.invalidateQueries({ queryKey: ['webhooks'], exact: true })
      toast.success(t('settings.webhooks.deletedToast', { name: webhook.name }))
    },
    onError: (error) => toast.error(describe(error, t('settings.webhooks.deleteFailed'))),
  })

  const retry = useMutation({
    mutationFn: (delivery: WebhookDeliveryRead) =>
      retryWebhookDelivery(delivery.webhook_id, delivery.id, token),
    onSuccess: (delivery) => {
      queryClient.invalidateQueries({ queryKey: ['webhooks'] })
      queryClient.invalidateQueries({ queryKey: ['webhooks', delivery.webhook_id, 'deliveries'] })
    },
    onError: (error) => toast.error(describe(error, t('settings.webhooks.retryFailed'))),
  })

  const processRetries = useMutation({
    mutationFn: () => processDueWebhookRetries(token),
    onSuccess: (result) => {
      setProcessResult(result)
      queryClient.invalidateQueries({ queryKey: ['webhooks'] })
      if (selectedId)
        queryClient.invalidateQueries({ queryKey: ['webhooks', selectedId, 'deliveries'] })
    },
    onError: (error) => toast.error(describe(error, t('settings.webhooks.retryFailed'))),
  })


  const onEventChange = (event: WebhookEvent, checked: boolean | 'indeterminate') => {
    setErrors((current) => ({ ...current, events: undefined }))
    setEvents((current) => {
      if (checked === true) return current.includes(event) ? current : [...current, event]
      return current.filter((item) => item !== event)
    })
  }

  const onCreate = () => {
    if (create.isPending) return
    const next = {
      name: name.trim() ? undefined : fieldError('missing'),
      url: url.trim() ? undefined : fieldError('missing'),
      events: events.length > 0 ? undefined : t('settings.webhooks.eventsRequired'),
    }
    setErrors(next)
    if (next.name || next.url || next.events) {
      document.getElementById(next.name ? 'webhook-name' : next.url ? 'webhook-url' : `webhook-event-${WEBHOOK_EVENTS[0]}`)?.focus()
      return
    }
    create.mutate()
  }

  const eventsText = (webhook: WebhookRead) =>
    webhook.events.length === 0
      ? t('settings.webhooks.allEvents')
      : webhook.events.map((event) => eventLabel(t, event)).join(t('settings.webhooks.listSeparator'))

  const activeSwitch = (webhook: WebhookRead) => (
    <label className="inline-flex min-h-11 shrink-0 items-center">
    <Switch
      checked={webhook.is_active}
      onCheckedChange={() => toggleActive.mutate(webhook)}
      aria-label={t('settings.webhooks.toggleActive', { name: webhook.name })}
      disabled={toggleActive.isPending}
    />
    </label>
  )
  const rowActions = (webhook: WebhookRead) => (
    <>
      <Button
        size="sm"
        variant="ghost"
        aria-pressed={selectedId === webhook.id}
        aria-label={t('settings.webhooks.viewDeliveries', { name: webhook.name })}
        onClick={() => setSelectedId(webhook.id)}
      >
        {t('settings.webhooks.deliveriesTitle')}
      </Button>
      <ConfirmAction
        trigger={
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('settings.webhooks.deleteWebhook', { name: webhook.name })}
            disabled={remove.isPending}
          >
            {t('settings.webhooks.delete')}
          </Button>
        }
        title={t('settings.webhooks.deleteTitle', { name: webhook.name })}
        body={t('settings.webhooks.deleteBody')}
        confirmLabel={t('settings.webhooks.deleteConfirm')}
        cancelLabel={t('settings.cancel')}
        onConfirm={() => remove.mutate(webhook)}
      />
    </>
  )

  return (
    <>
      <SettingsSection
        id="webhook-list-title"
        title={t('settings.webhooks.endpointsTitle')}
        actions={
          webhooks.length > 0 ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => processRetries.mutate()}
              disabled={processRetries.isPending}
              aria-busy={processRetries.isPending}
            >
              {t('settings.webhooks.processRetries')}
            </Button>
          ) : undefined
        }
      >
        {processResult ? (
          <p role="status" className="text-sm tabular-nums">
            {t('settings.webhooks.processedSummary', {
              processed: processResult.processed,
              succeeded: processResult.succeeded,
              remaining: processResult.remaining,
            })}
          </p>
        ) : null}

        {webhooksQuery.isError ? (
          <BlockError
            message={t('settings.webhooks.listLoadFailed')}
            onRetry={() => void webhooksQuery.refetch()}
            retrying={webhooksQuery.isFetching}
          />
        ) : webhooksQuery.isPending ? (
          <BlockLoading rows={2} />
        ) : webhooks.length === 0 ? (
          <BlockEmpty>{t('settings.webhooks.emptyTitle')}</BlockEmpty>
        ) : (
          <>
            <table data-testid="webhooks-table" className="hidden w-full text-sm lg:table">
              <thead>
                <tr className="border-b">
                  <th scope="col" className={th}>{t('settings.webhooks.cols.name')}</th>
                  <th scope="col" className={th}>{t('settings.webhooks.eventsTitle')}</th>
                  <th scope="col" className={th}>{t('settings.webhooks.table.status')}</th>
                  <th scope="col" className={th}>{t('settings.webhooks.cols.enabled')}</th>
                  <th scope="col" className="py-2">
                    <span className="sr-only">{t('settings.webhooks.table.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {webhooks.map((webhook) => (
                  <tr key={webhook.id} className={cn('border-b align-top', selectedId === webhook.id && 'bg-muted/50')}>
                    <th scope="row" className="py-2 pl-2 pr-4 text-left font-normal">
                      <span className="block font-medium [overflow-wrap:anywhere]">{webhook.name}</span>
                      <span className="block break-all text-xs text-muted-foreground">{webhook.url}</span>
                    </th>
                    <td className="py-2 pr-4">{eventsText(webhook)}</td>
                    <td className="py-2 pr-4">
                      <WebhookState webhook={webhook} />
                    </td>
                    <td className="pr-4">{activeSwitch(webhook)}</td>
                    <td className="py-1">
                      <div className="flex justify-end gap-1">{rowActions(webhook)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul role="list" data-testid="webhooks-list" className="divide-y border-y lg:hidden">
              {webhooks.map((webhook) => (
                <li key={webhook.id} className={cn('space-y-1 py-3 text-sm', selectedId === webhook.id && 'bg-muted/50')}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium [overflow-wrap:anywhere]">{webhook.name}</p>
                      <p className="break-all text-xs text-muted-foreground">{webhook.url}</p>
                    </div>
                    {activeSwitch(webhook)}
                  </div>
                  <p className="text-xs">
                    <WebhookState webhook={webhook} />
                    <span className="text-muted-foreground"> · {eventsText(webhook)}</span>
                  </p>
                  <div className="flex flex-wrap gap-1">{rowActions(webhook)}</div>
                </li>
              ))}
            </ul>
          </>
        )}
      </SettingsSection>

      {selectedWebhook ? (
        <SettingsSection
          id="webhook-deliveries-title"
          title={t('settings.webhooks.deliveriesFor', { name: selectedWebhook.name })}
        >
          <p className="text-sm tabular-nums text-muted-foreground">
            {t('settings.webhooks.lastFired', { date: when(selectedWebhook.last_fired_at) })}
          </p>
          {deliveryStats && deliveryStats.total > 0 ? (
            <p className="text-sm tabular-nums text-muted-foreground" data-testid="deliveries-stats">
              {t('settings.webhooks.stats.successRate', {
                pct: Math.round((deliveryStats.succeeded / deliveryStats.total) * 100),
                succeeded: deliveryStats.succeeded,
                total: deliveryStats.total,
              })}
              {' · '}
              {t('settings.webhooks.stats.lastSuccess', { date: when(deliveryStats.last_success_at) })}
            </p>
          ) : statsQuery.isLoading ? (
            <Skeleton className="h-4 w-72" data-testid="deliveries-stats-loading" />
          ) : null}

          <div role="group" aria-label={t('settings.webhooks.filterLabel')} className="flex flex-wrap gap-2">
            {DELIVERY_FILTERS.map(({ value, labelKey }) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={deliveryFilter === value ? 'secondary' : 'ghost'}
                aria-pressed={deliveryFilter === value}
                onClick={() => setDeliveryFilter(value)}
              >
                {t(labelKey)}
              </Button>
            ))}
          </div>

          {deliveriesQuery.isError ? (
            <BlockError
              message={t('settings.webhooks.loadFailed')}
              onRetry={() => void deliveriesQuery.refetch()}
              retrying={deliveriesQuery.isFetching}
            />
          ) : deliveriesQuery.isPending ? (
            <BlockLoading rows={3} />
          ) : deliveries.length === 0 ? (
            deliveryFilter !== 'all' ? (
              <BlockEmpty
                action={
                  <Button variant="outline" size="sm" onClick={() => setDeliveryFilter('all')}>
                    {t('settings.webhooks.clearFilter')}
                  </Button>
                }
              >
                {t('settings.webhooks.filterEmptyTitle')}
              </BlockEmpty>
            ) : (
              <BlockEmpty>{t('settings.webhooks.noDeliveriesTitle')}</BlockEmpty>
            )
          ) : (
            <>
              <div data-testid="deliveries-table" className="hidden md:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b">
                      <th scope="col" className={th}>{t('settings.webhooks.table.time')}</th>
                      <th scope="col" className={th}>{t('settings.webhooks.table.event')}</th>
                      <th scope="col" className={th}>{t('settings.webhooks.table.status')}</th>
                      <th scope="col" className={th}>{t('settings.webhooks.table.attempt')}</th>
                      <th scope="col" className={th}>{t('settings.webhooks.table.nextRetry')}</th>
                      <th scope="col" className="py-2">
                        <span className="sr-only">{t('settings.webhooks.table.actions')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {deliveries.map((delivery) => (
                      <DeliveryTableRow
                        key={delivery.id}
                        delivery={delivery}
                        retryPending={retry.isPending}
                        onRetry={() => retry.mutate(delivery)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
              <ul role="list" data-testid="deliveries-cards" className="divide-y border-y md:hidden">
                {deliveries.map((delivery) => (
                  <DeliveryListRow
                    key={delivery.id}
                    delivery={delivery}
                    retryPending={retry.isPending}
                    onRetry={() => retry.mutate(delivery)}
                  />
                ))}
              </ul>
              {deliveriesQuery.hasNextPage ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void deliveriesQuery.fetchNextPage()}
                  disabled={deliveriesQuery.isFetchingNextPage}
                  aria-busy={deliveriesQuery.isFetchingNextPage}
                >
                  {t('settings.webhooks.loadMore')}
                </Button>
              ) : null}
            </>
          )}
        </SettingsSection>
      ) : null}

      <SettingsSection id="webhook-create-title" title={t('settings.webhooks.createTitle')}>
        <form method="post"
          noValidate
          className="max-w-md space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            onCreate()
          }}
        >
          <TextField
            id="webhook-name"
            label={t('settings.webhooks.nameLabel')}
            maxLength={100}
            value={name}
            error={errors.name}
            onChange={(event) => {
              setName(event.target.value)
              setErrors((current) => ({ ...current, name: undefined }))
            }}
          />
          <TextField
            id="webhook-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            label={t('settings.webhooks.urlLabel')}
            hint={t('settings.webhooks.urlHint')}
            value={url}
            error={errors.url}
            onChange={(event) => {
              setUrl(event.target.value)
              setErrors((current) => ({ ...current, url: undefined }))
            }}
          />
          <PasswordField
            id="webhook-secret"
            autoComplete="off"
            label={t('settings.webhooks.secretLabel')}
            hint={t('settings.webhooks.secretHelp')}
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
          />
          <fieldset aria-describedby={errors.events ? 'webhook-events-error' : undefined}>
            <legend className="text-sm font-medium">{t('settings.webhooks.eventsTitle')}</legend>
            <div className="mt-1 flex flex-wrap gap-x-6">
              {WEBHOOK_EVENTS.map((event) => (
                <div key={event} className="flex min-h-11 items-center gap-2">
                  <Checkbox
                    id={`webhook-event-${event}`}
                    checked={events.includes(event)}
                    onCheckedChange={(checked) => onEventChange(event, checked)}
                  />
                  <Label htmlFor={`webhook-event-${event}`} className="cursor-pointer font-normal">
                    {eventLabel(t, event)}
                  </Label>
                </div>
              ))}
            </div>
            {errors.events ? (
              <p id="webhook-events-error" role="alert" className="text-sm text-destructive">
                {errors.events}
              </p>
            ) : null}
          </fieldset>
          {errors.form ? (
            <p role="alert" className="text-sm text-destructive">
              {errors.form}
            </p>
          ) : null}
          <Button type="submit" disabled={create.isPending} aria-busy={create.isPending}>
            {t('settings.webhooks.create')}
          </Button>
        </form>
      </SettingsSection>
    </>
  )
}
