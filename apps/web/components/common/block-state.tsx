'use client'

import type { UseQueryResult } from '@tanstack/react-query'
import { CircleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { ComponentPropsWithoutRef, ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { isConnectivityFailure } from '@/lib/api/errors'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { cn } from '@/lib/utils'

import { useConnectionBanner } from './connection-state'

/**
 * 區塊的四種狀態（DESIGN.md §7.4）：載入、空白、讀取失敗、有資料。
 *
 * 「讀不到」和「沒有資料」必須長得不一樣、說法也不一樣：
 * - `BlockEmpty`：置中的一句 muted 文字，加上最多一個動作。
 * - `BlockError`：靠左、有警示圖示、`role="alert"`，加上唯一一種寫法的「重試」。
 *   頁面頂端已有「全部重試」時，連不上伺服器的區塊只留一句 muted 文字。
 * 頁面不要自己組這些狀態，用 `QueryBlock` 包住 react-query 的結果即可。
 */

export function BlockLoading({
  rows = 3,
  label,
  className,
}: {
  /** 骨架列數；只放跟實際內容差不多的高度，避免載入後版面跳動。 */
  rows?: number
  /** 給輔助科技的進度文字，預設「載入中…」。 */
  label?: string
  className?: string
}) {
  const t = useTranslations('state')
  return (
    <div role="status" className={cn('space-y-2', className)}>
      <span className="sr-only">{label ?? t('loading')}</span>
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} aria-hidden className="h-11 w-full" />
      ))}
    </div>
  )
}

export function BlockEmpty({
  children,
  action,
  className,
  ...props
}: Omit<ComponentPropsWithoutRef<'div'>, 'children'> & {
  /** 一句原因，例如「還沒有物品。」 */
  children: ReactNode
  /** 最多一個動作（按鈕或連結）。 */
  action?: ReactNode
}) {
  return (
    <div className={cn('flex flex-col items-center gap-3 px-4 py-8 text-center', className)} {...props}>
      <p className="max-w-measure text-sm text-muted-foreground">{children}</p>
      {action}
    </div>
  )
}

export function BlockError({
  message,
  error,
  onRetry,
  retrying = false,
  className,
}: {
  /** 指定訊息；沒給就依 `error` 推導，兩者都沒有時用通用句。 */
  message?: ReactNode
  error?: unknown
  onRetry?: () => void
  retrying?: boolean
  className?: string
}) {
  const t = useTranslations('state')
  const translate = useApiErrorMessage()
  const bannerShown = useConnectionBanner((state) => state.shown)
  if (bannerShown && onRetry && (error === undefined || error === null || isConnectivityFailure(error))) {
    return <p className={cn('py-2 text-sm text-muted-foreground', className)}>{message ?? t('unavailable')}</p>
  }
  const text = message ?? (error === undefined ? t('loadFailed') : translate(error, t('loadFailed')))
  return (
    <div
      role="alert"
      className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm', className)}
    >
      <CircleAlert aria-hidden className="size-4 shrink-0 text-destructive" />
      <p className="min-w-0 flex-1 basis-40">{text}</p>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
          {t('retry')}
        </Button>
      )}
    </div>
  )
}

type QueryLike<T> = Pick<
  UseQueryResult<T>,
  'data' | 'error' | 'isPending' | 'isError' | 'isFetching' | 'refetch'
>

/**
 * 把一個 query 轉成四種狀態之一。已有資料時即使背景重新整理失敗也保留資料（§7.4）。
 *
 * ```tsx
 * <QueryBlock query={loans} isEmpty={(rows) => rows.length === 0} empty={t('loans.empty')}>
 *   {(rows) => <RowList>…</RowList>}
 * </QueryBlock>
 * ```
 */
export function QueryBlock<T>({
  query,
  children,
  isEmpty,
  empty,
  emptyAction,
  loading,
  loadingRows,
  errorMessage,
  className,
}: {
  query: QueryLike<T>
  children: (data: T) => ReactNode
  isEmpty?: (data: T) => boolean
  empty?: ReactNode
  emptyAction?: ReactNode
  /** 自訂骨架；預設為 `BlockLoading`。 */
  loading?: ReactNode
  loadingRows?: number
  errorMessage?: ReactNode
  className?: string
}) {
  if (query.data === undefined) {
    if (query.isError) {
      return (
        <BlockError
          className={className}
          message={errorMessage}
          error={query.error}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      )
    }
    return <>{loading ?? <BlockLoading rows={loadingRows} className={className} />}</>
  }
  if (isEmpty?.(query.data)) {
    return (
      <BlockEmpty className={className} action={emptyAction}>
        {empty}
      </BlockEmpty>
    )
  }
  return <>{children(query.data)}</>
}

