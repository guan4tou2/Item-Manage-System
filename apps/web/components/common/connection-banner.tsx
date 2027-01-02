'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { useCallback, useSyncExternalStore } from 'react'

import { Button } from '@/components/ui/button'
import { isConnectivityFailure } from '@/lib/api/errors'

import { useAutoRetry } from './use-auto-retry'

/** 同一頁有兩個以上的區塊因連線或伺服器問題讀不到時，才在頁面頂端集中提示。 */
const THRESHOLD = 2

/**
 * 頁面層級的「連不上伺服器」提示，附一顆「全部重試」（稽核 S-03）。
 * 各區塊仍顯示自己的 `BlockError`；這裡只是免去逐一點重試。離線時由既有的離線橫幅負責，不重複顯示。
 */
export function ConnectionBanner() {
  const t = useTranslations('state')
  const client = useQueryClient()
  // 外框常駐：每一頁讀取失敗的區塊在連線恢復後自己重試
  useAutoRetry()
  const cache = client.getQueryCache()

  const subscribe = useCallback((notify: () => void) => cache.subscribe(notify), [cache])
  const failed = useSyncExternalStore(
    subscribe,
    () =>
      cache
        .getAll()
        .filter(
          (query) =>
            query.state.status === 'error' &&
            query.getObserversCount() > 0 &&
            isConnectivityFailure(query.state.error),
        ).length,
    () => 0,
  )
  const online = useSyncExternalStore(
    (notify) => {
      window.addEventListener('online', notify)
      window.addEventListener('offline', notify)
      return () => {
        window.removeEventListener('online', notify)
        window.removeEventListener('offline', notify)
      }
    },
    () => navigator.onLine,
    () => true,
  )

  if (!online || failed < THRESHOLD) return null
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b bg-card px-4 py-2 text-sm print:hidden"
    >
      <p className="min-w-0 flex-1 basis-48">{t('connectionLost', { count: failed })}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() =>
          void client.refetchQueries({
            type: 'active',
            predicate: (query) => query.state.status === 'error',
          })
        }
      >
        {t('retryAll')}
      </Button>
    </div>
  )
}
