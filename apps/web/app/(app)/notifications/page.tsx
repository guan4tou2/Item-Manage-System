'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { Suspense, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { BlockEmpty, BlockLoading, QueryBlock } from '@/components/common/block-state'
import { PageFrame, PageHeading } from '@/components/common/page-frame'
import { showUndoToast } from '@/components/common/undo-toast'
import { NotificationItem } from '@/components/notifications/notification-item'
import { Button } from '@/components/ui/button'
import type { NotificationRead } from '@/lib/api/notifications'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import {
  useDeleteNotification,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
} from '@/lib/hooks/use-notifications'

const PAGE = 50
/** 刪除在這段時間後才送出，期間可以復原（DESIGN.md §7.4：可復原的動作不跳確認框）。 */
const UNDO_MS = 8000

function Notifications() {
  const t = useTranslations()
  const locale = useLocale()
  const describe = useApiErrorMessage()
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
