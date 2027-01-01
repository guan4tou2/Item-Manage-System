'use client'

import { type Query, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'

import { ApiError } from '@/lib/api/client'

const FIRST = 5000
const MAX = 30000

/** 只重試連線或伺服器問題；403、404 這類重試也不會變的錯誤留給使用者處理。 */
function recoverable(query: Query) {
  if (query.state.status !== 'error') return false
  const error = query.state.error
  return !(error instanceof ApiError) || error.status >= 500
}

/**
 * 伺服器重啟或網路恢復後，畫面上讀取失敗的區塊自己恢復，不用逐一按「重試」。
 * 只在分頁可見且連線時重試，間隔由 5 秒加倍到 30 秒；沒有失敗的區塊時不發出任何請求。
 */
export function useAutoRetry() {
  const client = useQueryClient()
  useEffect(() => {
    let delay = FIRST
    let timer = 0
    const filter = { type: 'active', predicate: recoverable } as const
    const retry = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      if (client.getQueryCache().findAll(filter).length === 0) return
      void client.refetchQueries(filter)
    }
    const tick = () => {
      const failed = client.getQueryCache().findAll(filter).length > 0
      if (failed) retry()
      delay = failed ? Math.min(delay * 2, MAX) : FIRST
      timer = window.setTimeout(tick, delay)
    }
    timer = window.setTimeout(tick, delay)
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', retry)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', retry)
    }
  }, [client])
}
