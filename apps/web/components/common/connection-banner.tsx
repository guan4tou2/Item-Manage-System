'use client'

import { notifyManager, useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

import { Button } from '@/components/ui/button'
import { isConnectivityFailure } from '@/lib/api/errors'

import { useConnectionBanner } from './connection-state'
import { useAutoRetry } from './use-auto-retry'

/** 同一頁有兩個以上的區塊因連線或伺服器問題讀不到時，才在頁面頂端集中提示。 */
const THRESHOLD = 2

/**
 * 頁面層級的「連不上伺服器」提示，附一顆「全部重試」（稽核 S-03）。
 * 顯示期間這是整頁唯一的重試；各區塊的 `BlockError` 改為一句安靜的說明（RO-31）。
 * 重試當下查詢會暫時離開失敗狀態，橫幅留到有結果為止，不會閃一下又回來。
 * 離線時由既有的離線橫幅負責，不重複顯示。
 */
export function ConnectionBanner() {
  const t = useTranslations('state')
  const client = useQueryClient()
  // 外框常駐：每一頁讀取失敗的區塊在連線恢復後自己重試
  useAutoRetry()
  const cache = client.getQueryCache()

  // 其他元件在繪製時建立查詢也會觸發通知，所以排到之後再更新（和 useIsFetching 相同）
  const subscribe = useCallback(
    (notify: () => void) => cache.subscribe(notifyManager.batchCalls(notify)),
    [cache],
  )
  // 快照要是基本型別：失敗的數量，以及還在讀、尚無資料的數量
  const snapshot = useSyncExternalStore(
    subscribe,
    () => {
      const active = cache.getAll().filter((query) => query.getObserversCount() > 0)
      const failures = active.filter(
        (query) => query.state.status === 'error' && isConnectivityFailure(query.state.error),
      ).length
      const reading = active.filter(
        (query) => query.state.data === undefined && query.state.fetchStatus === 'fetching',
      ).length
      return `${failures}/${reading}`
    },
    () => '0/0',
  )
  const [failed = 0, reading = 0] = snapshot.split('/').map(Number)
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

  const [held, setHeld] = useState(0)
  const count = failed >= THRESHOLD ? Math.max(failed, reading > 0 ? held : 0) : reading > 0 ? held : 0
  useEffect(() => setHeld(count), [count])
  const shown = online && count > 0
  useEffect(() => {
    useConnectionBanner.setState({ shown })
    return () => useConnectionBanner.setState({ shown: false })
  }, [shown])

  if (!shown) return null
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b bg-card px-4 py-2 text-sm print:hidden"
    >
      <p className="min-w-0 flex-1 basis-48">{t('connectionLost', { count })}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-busy={reading > 0}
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
