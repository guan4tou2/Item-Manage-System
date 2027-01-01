import Link from 'next/link'
import type { ComponentPropsWithoutRef, ReactNode } from 'react'

import { cn } from '@/lib/utils'

/**
 * 手機清單用的「收據行」（DESIGN.md §7.2、§9）：細分隔線、每列不另加邊框。
 *
 * ```tsx
 * <RowList aria-label={t('items.title')}>
 *   <ListRow href={`/items/${item.id}`} title={item.name} subtitle={item.locationPath}
 *            value={`${item.quantity} ${item.unit}`} badge={<ExpiryBadge … />} />
 * </RowList>
 * ```
 */
export function RowList({ className, ...props }: ComponentPropsWithoutRef<'ul'>) {
  return <ul role="list" className={cn('divide-y border-y', className)} {...props} />
}

export function ListRow({
  title,
  subtitle,
  value,
  badge,
  leading,
  actions,
  href,
  className,
}: {
  /** 主文字，可換行（長名稱不截斷）。 */
  title: ReactNode
  /** 第二行 muted 文字：位置、分類、時間等。 */
  subtitle?: ReactNode
  /** 右側的關鍵數字或狀態文字，等寬數字。 */
  value?: ReactNode
  /** 最多一枚狀態徽章（DESIGN.md §2.1）。 */
  badge?: ReactNode
  /** 列首：核取方塊或縮圖。 */
  leading?: ReactNode
  /** 列尾的操作（圖示按鈕或一個小按鈕）；不在連結範圍內。 */
  actions?: ReactNode
  /** 有給時整列（操作除外）是一個連結。 */
  href?: string
  className?: string
}) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium [overflow-wrap:anywhere]">{title}</span>
        {subtitle && (
          <span className="mt-0.5 block text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {subtitle}
          </span>
        )}
      </span>
      {(value || badge) && (
        <span className="flex shrink-0 flex-col items-end gap-1 text-right">
          {value && <span className="text-sm tabular-nums">{value}</span>}
          {badge}
        </span>
      )}
    </>
  )
  const main = 'flex min-h-11 min-w-0 flex-1 items-center gap-3 py-2.5'
  return (
    <li className={cn('flex min-w-0 items-center gap-2', className)}>
      {leading && <span className="flex shrink-0 items-center">{leading}</span>}
      {href ? (
        // typedRoutes：呼叫端傳入的是既有路由字串
        <Link href={href as never} className={cn(main, 'rounded-sm hover:bg-accent/60')}>
          {body}
        </Link>
      ) : (
        <div className={main}>{body}</div>
      )}
      {actions && <span className="flex shrink-0 items-center gap-1">{actions}</span>}
    </li>
  )
}
