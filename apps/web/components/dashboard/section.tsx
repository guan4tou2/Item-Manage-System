import type { ReactNode } from 'react'

/** 首頁區塊：標題加留白，不另加卡片邊框（DESIGN.md §2.1）。 */
export function DashboardSection({
  title,
  action,
  children,
  ...props
}: {
  title: string
  /** 標題右側最多一個連結。 */
  action?: ReactNode
  children: ReactNode
  'data-testid'?: string
}) {
  return (
    <section className="min-w-0 space-y-2" aria-label={title} {...props}>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3">
        <h2 className="text-base font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

export const sectionLink =
  'inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline'
export const rowLink =
  '-mx-2 flex min-h-11 min-w-0 items-center justify-between gap-3 rounded-sm px-2 py-2 text-sm hover:bg-accent/60'
