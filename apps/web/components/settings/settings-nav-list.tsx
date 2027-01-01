'use client'

import { ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'

import { BlockError } from '@/components/common/block-state'
import { ListRow, RowList } from '@/components/common/list-row'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useMe } from '@/lib/hooks/use-profile'
import { cn } from '@/lib/utils'

import { SETTINGS_GROUPS, settingsPageMessageKey, type SettingsPageDef } from './settings-nav'

/** 搜尋比對忽略全半形與英文大小寫（DESIGN.md §7.1、I18N-04）。 */
function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase().trim()
}

/**
 * 依權限與搜尋字詞篩選設定頁。管理員頁面對非管理員完全不列出。
 * 搜尋比對群組名稱、頁面名稱與不顯示的關鍵字（`<page>.keywords`），畫面上不需要逐頁說明文字。
 */
export function useSettingsNav(query: string) {
  const t = useTranslations()
  const me = useMe()
  const storedAdmin = useAuthStore((state) => state.user?.is_admin)
  const isAdmin = (me.data?.is_admin ?? storedAdmin) === true
  const term = normalize(query)
  const groups = SETTINGS_GROUPS.map((group) => {
    const groupTitle = t(`settings.index.groups.${group.id}.title`)
    const pages = group.pages
      .filter((page) => isAdmin || !page.adminOnly)
      .map((page) => {
        const key = settingsPageMessageKey(page)
        return { ...page, title: t(`${key}.title`), keywords: t(`${key}.keywords`) }
      })
      .filter(
        (page) =>
          term === '' ||
          [groupTitle, page.title, page.keywords].some((text) => normalize(text).includes(term)),
      )
    return { id: group.id, title: groupTitle, pages }
  }).filter((group) => group.pages.length > 0)
  return { groups, me, isAdmin }
}

function isCurrent(pathname: string | null, page: SettingsPageDef) {
  return pathname === page.href || pathname?.startsWith(`${page.href}/`) === true
}

/**
 * 設定的分區清單。
 * - `sidebar`：桌面常駐在內容左側，標示目前頁面，換頁不必回到索引。
 * - `index`：手機與平板的 `/settings`，分組清單逐層進入。
 */
export function SettingsNavList({ variant }: { variant: 'sidebar' | 'index' }) {
  const t = useTranslations()
  const pathname = usePathname()
  const searchId = useId()
  const [query, setQuery] = useState('')
  const { groups, me } = useSettingsNav(query)
  const sidebar = variant === 'sidebar'

  return (
    <div className={sidebar ? 'space-y-4' : 'space-y-6'}>
      <div className="flex min-w-0 items-center gap-2">
        <label htmlFor={searchId} className="sr-only">
          {t('interface.settingsSearch')}
        </label>
        <Input
          id={searchId}
          type="search"
          className={cn('min-w-0 flex-1', sidebar && 'lg:h-9 lg:min-h-9')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('interface.settingsSearch')}
        />
        {query && !sidebar ? (
          <Button variant="ghost" onClick={() => setQuery('')}>
            {t('interface.clearQuery')}
          </Button>
        ) : null}
      </div>

      {groups.length === 0 ? (
        <div className="space-y-2">
          <p role="status" className="text-sm text-muted-foreground">
            {t('interface.settingsEmpty')}
          </p>
          {sidebar ? (
            <Button variant="outline" size="sm" onClick={() => setQuery('')}>
              {t('interface.clearQuery')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {groups.map((group) => {
        const headingId = `${searchId}-${group.id}`
        // 側欄在 DOM 裡排在頁面 h1 之前，群組名稱不用標題元素，避免標題層級倒置（A11Y-06）。
        const Heading = sidebar ? 'p' : 'h2'
        return (
          <section key={group.id} aria-labelledby={headingId} className="space-y-1">
            <Heading
              id={headingId}
              className={cn(
                'font-semibold',
                sidebar ? 'px-2 text-xs text-muted-foreground' : 'text-sm text-muted-foreground',
              )}
            >
              {group.title}
            </Heading>
            {sidebar ? (
              <ul>
                {group.pages.map((page) => {
                  const current = isCurrent(pathname, page)
                  return (
                    <li key={page.id}>
                      <Link
                        href={page.href}
                        aria-current={current ? 'page' : undefined}
                        className={cn(
                          'flex min-h-9 items-center rounded-md px-2 py-1.5 text-sm hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                          current ? 'bg-accent font-semibold text-foreground' : 'text-foreground',
                        )}
                      >
                        {page.title}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <RowList>
                {group.pages.map((page) => (
                  <ListRow
                    key={page.id}
                    href={page.href}
                    title={page.title}
                    value={<ChevronRight aria-hidden className="size-4 text-muted-foreground" />}
                  />
                ))}
              </RowList>
            )}
          </section>
        )
      })}

      {me.isError ? (
        <BlockError
          message={t('settings.adminOnly.error')}
          onRetry={() => void me.refetch()}
          retrying={me.isFetching}
        />
      ) : null}
    </div>
  )
}
