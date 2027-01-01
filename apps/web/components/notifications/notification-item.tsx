'use client'

import Link from 'next/link'
import { X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'

import { formatRelativeTime } from '@/components/dashboard/relative-time'
import { Button } from '@/components/ui/button'
import type { NotificationRead } from '@/lib/api/notifications'
import { cn } from '@/lib/utils'

interface Props {
  row: NotificationRead
  /** 點開通知時呼叫（標為已讀）；有連結的通知由連結本身負責前往。 */
  onOpen: (row: NotificationRead) => void
  onDelete: (row: NotificationRead) => void
}

const main =
  '-mx-2 flex min-h-11 w-[calc(100%+1rem)] flex-col items-stretch gap-0.5 rounded-sm px-2 py-2 text-left hover:bg-accent/60'

/** 一則通知：整列可點（44px 以上），刪除鈕在同一列右側，不另佔一行。 */
export function NotificationItem({ row, onOpen, onDelete }: Props) {
  const t = useTranslations()
  const locale = useLocale()
  const unread = row.read_at === null
  const restockItemId =
    row.type === 'low_stock'
      ? row.link?.match(/^\/items\/([0-9a-f-]{36})(?:[/?#]|$)/i)?.[1]
      : undefined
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
            unread ? 'font-semibold' : 'font-medium',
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
    </>
  )
  return (
    <li className="flex items-start gap-1 py-1">
      <div className="min-w-0 flex-1">
        {row.link ? (
          <Link href={row.link as never} className={main} onClick={() => onOpen(row)}>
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
