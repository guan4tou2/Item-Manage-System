'use client'

import type { Route } from 'next'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

export interface SectionNavItem {
  href: Route
  label: string
  /** 只在網址完全相同時標示為目前頁面（用在區段首頁，例如 `/settings`）。 */
  exact?: boolean
}

export interface SectionNavGroup {
  /** 群組標題；只有一組時可省略。 */
  label?: string
  items: readonly SectionNavItem[]
}

/**
 * 有很多子頁的區段（設定）在桌面寬度常駐一欄子頁清單（DESIGN.md §7.1）：
 * 換子頁不用先回到區段首頁。lg 以下不顯示，手機與平板沿用區段首頁加返回連結。
 *
 * 放在區段的 `layout.tsx`，子頁照常用 `PageFrame`：
 *
 * ```tsx
 * <SectionLayout label={t('settings.title')} groups={groups}>{children}</SectionLayout>
 * ```
 */
export function SectionLayout({
  label,
  groups,
  notice,
  children,
}: {
  /** 子頁清單的無障礙名稱，通常是區段名稱。 */
  label: string
  groups: readonly SectionNavGroup[]
  /**
   * 整個區段共用的提示，放在內容上方。只在清單常駐的寬度（1024px 以上）顯示：
   * 較窄時使用者會先經過區段首頁，提示放在那裡。
   */
  notice?: ReactNode
  children: ReactNode
}) {
  const pathname = usePathname()
  return (
    <div className="mx-auto w-full max-w-7xl lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:pl-6">
      <nav
        aria-label={label}
        className="sticky top-16 hidden max-h-[calc(100dvh-4rem)] self-start overflow-y-auto overscroll-contain py-6 pr-2 lg:block print:hidden"
      >
        {groups.map((group, index) => (
          <div key={group.label ?? index} className={cn(index > 0 && 'mt-4')}>
            {group.label && (
              <p className="px-3 pb-1 text-sm font-semibold text-foreground">{group.label}</p>
            )}
            <ul role="list">
              {group.items.map((item) => {
                const active = item.exact
                  ? pathname === item.href
                  : pathname === item.href || pathname.startsWith(`${item.href}/`)
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex min-h-11 items-center rounded-md px-3 text-sm transition-colors focus-visible:outline-offset-[-2px]',
                        active
                          ? 'bg-accent font-medium text-primary'
                          : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                      )}
                    >
                      {item.label}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="min-w-0">
        {notice && <div className="hidden px-6 pt-6 empty:hidden lg:block">{notice}</div>}
        {children}
      </div>
    </div>
  )
}
