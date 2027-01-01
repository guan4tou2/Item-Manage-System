'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useQueries } from '@tanstack/react-query'
import { useLocale, useTranslations } from 'next-intl'
import { Suspense, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { BlockEmpty, BlockLoading, QueryBlock } from '@/components/common/block-state'
import { PageFrame, PageHeading } from '@/components/common/page-frame'
import { showUndoToast } from '@/components/common/undo-toast'
import { useAutoRetry } from '@/components/dashboard/use-auto-retry'
import {
  NotificationItem,
  notificationItemId,
  type StaleNotice,
} from '@/components/notifications/notification-item'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api/client'
import { getItem } from '@/lib/api/items'
import type { NotificationRead } from '@/lib/api/notifications'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useAccessToken } from '@/lib/auth/use-auth'
import {
  useDeleteNotification,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
} from '@/lib/hooks/use-notifications'

const PAGE = 50
/** 最多核對這麼多件物品的現況，避免一次發出太多請求。 */
const CHECKED = 20

/**
 * 通知的內文是產生當下的快照。這裡讀物品現在的狀態，標出已經補足或物品已刪除的通知，
 * 讓畫面不會一直說「目前數量：1」。讀不到現況時不標示。
 */
function useStaleNotices(rows: NotificationRead[]) {
  const token = useAccessToken()
  const ids = [...new Set(rows.map(notificationItemId).filter((id) => id !== undefined))].slice(
    0,
    CHECKED,
  )
  const states = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['items', id],
      queryFn: () => getItem(id, token),
      enabled: token !== null,
      retry: false,
      staleTime: 30_000,
    })),
  })
  const stale = new Map<string, StaleNotice>()
  ids.forEach((id, index) => {
    const state = states[index]
    if (state?.error instanceof ApiError && state.error.status === 404) {
      stale.set(id, { kind: 'deleted' })
    } else if (state?.data) {
      const { quantity, min_quantity: minimum, unit } = state.data
      if (minimum == null || quantity > minimum) {
        stale.set(id, { kind: 'restocked', quantity, unit: unit ?? '' })
      }
    }
  })
  return (row: NotificationRead) => {
    const id = notificationItemId(row)
    const state = id ? stale.get(id) : undefined
    // 「已補足」只對低庫存通知有意義；物品已刪除則對所有連到它的通知都成立。
    return state?.kind === 'restocked' && row.type !== 'low_stock' ? undefined : state
  }
}
/** 刪除在這段時間後才送出，期間可以復原（DESIGN.md §7.4：可復原的動作不跳確認框）。 */
const UNDO_MS = 8000

function Notifications() {
  const t = useTranslations()
  const locale = useLocale()
  const describe = useApiErrorMessage()
  useAutoRetry()
  const unreadOnly = useSearchParams().get('filter') === 'unread'
  const [limit, setLimit] = useState(PAGE)
  const [hidden, setHidden] = useState<string[]>([])
  const timers = useRef(new Map<string, number>())
  const query = useNotifications({ unreadOnly, limit, offset: 0 })
  const markRead = useMarkNotificationRead()
  const markAllRead = useMarkAllNotificationsRead()
  const del = useDeleteNotification()
  const commit = useRef<(id: string) => void>(() => {})
  useEffect(() => {
    commit.current = (id) => {
      timers.current.delete(id)
      del.mutate(id, {
        onError: (error) => {
          setHidden((ids) => ids.filter((value) => value !== id))
          toast.error(describe(error, t('notifications.deleteFailed')))
        },
      })
    }
  })
  // 離開頁面時，還在等待復原的刪除立即送出。
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const [id, timer] of pending) {
        window.clearTimeout(timer)
        commit.current(id)
      }
    }
  }, [])

  function remove(row: NotificationRead) {
    setHidden((ids) => [...ids, row.id])
    timers.current.set(
      row.id,
      window.setTimeout(() => commit.current(row.id), UNDO_MS),
    )
    showUndoToast(t('notifications.deleted'), {
      undoLabel: t('state.undo'),
      durationMs: UNDO_MS,
      onUndo: () => {
        window.clearTimeout(timers.current.get(row.id))
        timers.current.delete(row.id)
        setHidden((ids) => ids.filter((value) => value !== row.id))
      },
    })
  }

  const staleFor = useStaleNotices(query.data?.items ?? [])
  const unreadCount = query.data?.unread_count ?? 0
  const filterLink =
    'inline-flex min-h-11 items-center gap-1.5 border-b-2 border-transparent px-3 text-sm font-medium text-muted-foreground hover:border-border hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-primary'

  return (
    <PageFrame width="reading">
      <PageHeading title={t('notifications.title')}>
        {unreadCount > 0 && (
          <Button
            variant="outline"
            onClick={() =>
              markAllRead.mutate(undefined, {
                onError: (error) => toast.error(describe(error, t('notifications.markFailed'))),
              })
            }
            disabled={markAllRead.isPending}
          >
            {t('notifications.actions.markAllRead')}
          </Button>
        )}
      </PageHeading>

      <nav aria-label={t('notifications.filters.label')} className="flex border-b">
        <Link
          href="/notifications"
          replace
          aria-current={unreadOnly ? undefined : 'page'}
          className={filterLink}
        >
          {t('notifications.filters.all')}
        </Link>
        <Link
          href="/notifications?filter=unread"
          replace
          aria-current={unreadOnly ? 'page' : undefined}
          className={filterLink}
        >
          {t('notifications.filters.unread')}
          {unreadCount > 0 && (
            <span className="tabular-nums">{new Intl.NumberFormat(locale).format(unreadCount)}</span>
          )}
        </Link>
      </nav>

      <QueryBlock query={query} loadingRows={4}>
        {(data) => {
          const rows = data.items.filter((row) => !hidden.includes(row.id))
          if (rows.length === 0) {
            return (
              <BlockEmpty
                action={
                  unreadOnly ? (
                    <Button asChild variant="outline">
                      <Link href="/notifications" replace>
                        {t('notifications.empty.showAll')}
                      </Link>
                    </Button>
                  ) : undefined
                }
              >
                {t(unreadOnly ? 'notifications.empty.unread' : 'notifications.empty.title')}
              </BlockEmpty>
            )
          }
          return (
            <>
              <ul className="divide-y border-y" aria-label={t('notifications.title')}>
                {rows.map((row) => (
                  <NotificationItem
                    key={row.id}
                    row={row}
                    stale={staleFor(row)}
                    onOpen={(item) => {
                      if (item.read_at === null) markRead.mutate(item.id)
                    }}
                    onDelete={remove}
                  />
                ))}
              </ul>
              {data.total > data.items.length && (
                <Button
                  variant="outline"
                  disabled={query.isFetching}
                  onClick={() => setLimit((value) => value + PAGE)}
                >
                  {t('notifications.loadMore')}
                </Button>
              )}
            </>
          )
        }}
      </QueryBlock>
    </PageFrame>
  )
}

export default function NotificationsPage() {
  return (
    <Suspense
      fallback={
        <PageFrame width="reading">
          <BlockLoading rows={4} />
        </PageFrame>
      }
    >
      <Notifications />
    </Suspense>
  )
}
