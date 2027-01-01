'use client'

import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { PageFrame, PageHeading } from '@/components/common/page-frame'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { ChevronRight } from 'lucide-react'

import { CheckForUpdate } from '@/components/pwa/service-worker-provider'
import { BootstrapAdminButton } from '@/components/settings/bootstrap-admin-button'
import { SETTINGS_GROUPS, settingsPageMessageKey } from '@/components/settings/settings-nav'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useMe } from '@/lib/hooks/use-profile'

export default function SettingsPage() {
  const t = useTranslations()
  const me = useMe()
  const isAdmin = me.data?.is_admin === true
  const [query, setQuery] = useState('')
  const term = query.trim().normalize('NFKC').toLowerCase()
  const groups = SETTINGS_GROUPS.map((group) => ({
    ...group,
    pages: group.pages.filter((page) => {
      if (page.adminOnly && !isAdmin) return false
      return (
        !term ||
        [
          t(`settings.index.groups.${group.id}.title`),
          t(`${settingsPageMessageKey(page)}.title`),
          t(`${settingsPageMessageKey(page)}.description`),
        ].some((label) => label.normalize('NFKC').toLowerCase().includes(term))
      )
    }),
  })).filter((group) => group.pages.length > 0)

  return (
    <PageFrame width="reading">
      <PageHeading title={t('settings.title')} description={t('settings.subtitle')}>
        <CheckForUpdate />
      </PageHeading>
      <div className="flex min-w-0 items-center gap-2">
        <Input
          type="search"
          className="min-w-0 flex-1"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('interface.settingsSearch')}
          aria-label={t('interface.settingsSearch')}
        />
        {query && (
          <Button variant="ghost" onClick={() => setQuery('')}>
            {t('interface.clearQuery')}
          </Button>
        )}
      </div>
      {me.isError ? (
        <Card className="border-dashed">
          <CardContent className="space-y-3 pt-6">
            <p className="text-sm text-muted-foreground">{t('settings.index.loadError')}</p>
            <Button size="sm" variant="outline" onClick={() => me.refetch()}>
              {t('settings.index.retry')}
            </Button>
          </CardContent>
        </Card>
      ) : me.isLoading ? (
        <div
          aria-busy="true"
          aria-label={t('settings.index.loading')}
          className="grid gap-4 md:grid-cols-2"
        >
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-lg border bg-muted/40" />
          ))}
        </div>
      ) : (
        <div className="divide-y rounded-lg border bg-card px-4 sm:px-6">
          {!groups.length && (
            <p role="status" className="py-8 text-sm text-muted-foreground">
              {t('interface.settingsEmpty')}
            </p>
          )}
          {groups.map((group) => (
            <section
              key={group.id}
              aria-labelledby={'group-' + group.id}
              className="grid gap-x-8 gap-y-2 py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
            >
              <div className="space-y-1 md:pt-2">
                <h2 id={'group-' + group.id} className="font-semibold">
                  {t(`settings.index.groups.${group.id}.title`)}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {t(`settings.index.groups.${group.id}.description`)}
                </p>
              </div>
              <ul className="min-w-0 divide-y">
                {group.pages.map((page) => (
                  <li key={page.id}>
                    <Link
                      href={page.href}
                      className="group -mx-2 flex min-h-11 items-center gap-3 rounded-md px-2 py-3 text-sm transition-colors hover:bg-muted"
                    >
                      <span className="space-y-1 min-w-0 flex-1">
                        <span className="block font-medium">
                          {t(`${settingsPageMessageKey(page)}.title`)}
                        </span>
                        <span className="block text-muted-foreground">
                          {t(`${settingsPageMessageKey(page)}.description`)}
                        </span>
                      </span>
                      <ChevronRight
                        aria-hidden
                        className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {!me.isError && !me.isLoading && !isAdmin && <BootstrapAdminButton />}
    </PageFrame>
  )
}
