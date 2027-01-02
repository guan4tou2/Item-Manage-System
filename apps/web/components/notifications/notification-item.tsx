'use client'

import Link from 'next/link'
import { X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'

import { formatRelativeTime } from '@/lib/format/date'
import { Button } from '@/components/ui/button'
import type { NotificationRead } from '@/lib/api/notifications'
import { cn } from '@/lib/utils'

/** 通知產生之後物品的現況：已補足，或物品已經刪除（連結會到不了）。 */
export type StaleNotice =
  | { kind: 'restocked'; quantity: number; unit: string }
  | { kind: 'deleted' }

const ITEM_LINK = /^\/items\/([0-9a-f-]{36})(?:[/?#]|$)/i

/** 通知連到哪一件物品；不是物品通知時為 undefined。 */
export function notificationItemId(row: NotificationRead) {
  return row.link?.match(ITEM_LINK)?.[1]
}

interface Props {
  row: NotificationRead
  stale?: StaleNotice
  /** 點開通知時呼叫（標為已讀）；有連結的通知由連結本身負責前往。 */
  onOpen: (row: NotificationRead) => void
  onDelete: (row: NotificationRead) => void
}

const main =
  '-mx-2 flex min-h-11 w-[calc(100%+1rem)] flex-col items-stretch gap-0.5 rounded-sm px-2 py-2 text-left hover:bg-accent/60'

/** 一則通知：整列可點（44px 以上），刪除鈕在同一列右側，不另佔一行。 */
export function NotificationItem({ row, stale, onOpen, onDelete }: Props) {
  const t = useTranslations()
  const locale = useLocale()
  const unread = row.read_at === null
  const needsRestock = row.type === 'low_stock' || row.type === 'running_out'
  const restockItemId = needsRestock && !stale ? notificationItemId(row) : undefined
  const link = stale?.kind === 'deleted' ? null : row.link
  const body = (
    <>
      <span className="flex items-baseline gap-2">
        {unread && (
          <>
            <span
              data-testid="unread-dot"
              aria-hidden
              className="size-2 shrink-0 -translate-y-px rounded-full bg-primary"
            />
            <span className="sr-only">{t('notifications.unread')}</span>
          </>
        )}
        <span
          className={cn(
            'min-w-0 flex-1 text-sm [overflow-wrap:anywhere]',
            stale ? 'font-normal' : unread ? 'font-semibold' : 'font-medium',
          )}
        >
          {row.title}
        </span>
        <time dateTime={row.created_at} className="shrink-0 text-xs text-muted-foreground">
          {formatRelativeTime(row.created_at, locale)}
        </time>
      </span>
      {row.body && (
        <span className="text-sm [overflow-wrap:anywhere] text-muted-foreground">{row.body}</span>
      )}
      {stale && (
        <span className="text-sm" data-testid="stale-notice">
          {stale.kind === 'deleted'
            ? t('notifications.stale.deleted')
            : t('notifications.stale.restocked', { quantity: stale.quantity, unit: stale.unit })}
        </span>
      )}
    </>
  )
  return (
    <li className="flex items-start gap-1 py-1">
      <div className="min-w-0 flex-1">
        {link ? (
          <Link href={link as never} className={main} onClick={() => onOpen(row)}>
            {body}
          </Link>
        ) : (
          <button type="button" className={main} onClick={() => onOpen(row)}>
            {body}
          </button>
        )}
        {restockItemId && (
          <Link
            href={{ pathname: '/shopping', query: { item: restockItemId } }}
            className="inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            {t('shopping.reviewRestock')}
          </Link>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0 text-muted-foreground"
        aria-label={t('notifications.actions.deleteNamed', { title: row.title })}
        onClick={() => onDelete(row)}
      >
        <X aria-hidden />
      </Button>
    </li>
  )
}
