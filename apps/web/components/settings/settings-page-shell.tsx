'use client'

import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'

import { BackLink } from '@/components/common/back-link'
import { PageFrame, PageHeading } from '@/components/common/page-frame'

/**
 * 設定子頁的外框。
 * - 手機與平板：標題上方是回到「設定」的 `BackLink`（兩層以上頁面，DESIGN.md §7.1）。
 * - 桌面：分區清單常駐在左側（`SettingsSectionLayout`），這裡不再顯示返回連結。
 *
 * `width="form"`（預設）給單欄表單，行長不超過 48rem；`width="wide"` 給表格頁。
 * `description` 只在說明範圍、限制或後果時才傳（S-15）。
 */
export function SettingsPageShell({
  title,
  description,
  width = 'form',
  actions,
  children,
}: {
  title: string
  description?: ReactNode
  width?: 'form' | 'wide'
  actions?: ReactNode
  children: ReactNode
}) {
  const t = useTranslations()
  return (
    <PageFrame width={width === 'wide' ? 'reading' : 'form'} className="lg:mx-0">
      <div>
        <div className="lg:hidden">
          <BackLink href="/settings">{t('settings.title')}</BackLink>
        </div>
        <PageHeading title={title} description={description}>
          {actions}
        </PageHeading>
      </div>
      <div className="space-y-6">{children}</div>
    </PageFrame>
  )
}

/** 頁內分區：小標題加留白，不包卡片（DESIGN.md §2.1）。 */
export function SettingsSection({
  title,
  description,
  actions,
  children,
  id,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
  id?: string
}) {
  return (
    <section aria-labelledby={id} className="space-y-3 border-t pt-6 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {description ? (
        <p className="max-w-measure text-sm text-muted-foreground">{description}</p>
      ) : null}
      {children}
    </section>
  )
}
