'use client'

import { ChevronRight } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'

import { BlockError } from '@/components/common/block-state'
import { ListRow, RowList } from '@/components/common/list-row'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useMe } from '@/lib/hooks/use-profile'

import { SETTINGS_GROUPS, settingsPageMessageKey } from './settings-nav'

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

/** 手機與平板的設定索引：可搜尋的分組清單，逐層進入。桌面的常駐清單見 `SettingsSectionLayout`。 */
export function SettingsNavList() {
  const t = useTranslations()
  const searchId = useId()
  const [query, setQuery] = useState('')
  const { groups, me } = useSettingsNav(query)

  return (
    <div className="space-y-6">
      <div className="flex min-w-0 items-center gap-2">
        <label htmlFor={searchId} className="sr-only">
          {t('interface.settingsSearch')}
        </label>
        <Input
          id={searchId}
          type="search"
          className="min-w-0 flex-1"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('interface.settingsSearch')}
        />
        {query ? (
          <Button variant="ghost" onClick={() => setQuery('')}>
            {t('interface.clearQuery')}
          </Button>
        ) : null}
      </div>

      {groups.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('interface.settingsEmpty')}
        </p>
      ) : null}

      {groups.map((group) => {
        const headingId = `${searchId}-${group.id}`
        return (
          <section key={group.id} aria-labelledby={headingId} className="space-y-1">
            <h2 id={headingId} className="text-sm font-semibold text-muted-foreground">
              {group.title}
            </h2>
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
