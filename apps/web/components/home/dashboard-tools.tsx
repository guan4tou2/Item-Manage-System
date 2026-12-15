'use client'

import { Plus, ScanLine } from 'lucide-react'
import Link from 'next/link'
import { PhotoBrowser } from './photo-browser'
import { HouseholdSearch } from './household-search'
import { HomeShortcuts } from './home-shortcuts'
import { useTranslations } from 'next-intl'

import { WelcomeSetupButton } from '@/components/dashboard/welcome-setup'
import { EditableOnly } from '@/components/common/editable-only'
import { Button } from '@/components/ui/button'
import { useItems } from '@/lib/hooks/use-items'

export function DashboardTools({ empty, simple = false }: { empty?: boolean; simple?: boolean }) {
  const l = useTranslations('living')
  const t = useTranslations('home')
  const favorites = useItems({ favorite: true, ownerScope: 'mine', perPage: 6 })
  return (
    <div className="space-y-2">
      <div className="grid min-w-0 items-start gap-2 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-4">
        <HouseholdSearch />
        <div className="ims-dashboard-actions flex flex-wrap gap-2 [&_a]:h-auto [&_a]:min-h-11 [&_a]:px-2 [&_a]:whitespace-normal sm:[&_a]:px-4 lg:[&_a]:min-h-[50px] lg:[&_a]:flex-none lg:[&_a]:whitespace-nowrap">
          <EditableOnly>
            <Button
              variant={empty ? 'outline' : 'default'}
              className="flex-[1.5] sm:flex-1 lg:flex-none"
              asChild
            >
              <Link href="/items/new">
                <Plus className="hidden min-[370px]:block" aria-hidden />
                {t('addItem')}
              </Link>
            </Button>
          </EditableOnly>
          <Button variant="outline" className="flex-1" asChild>
            <Link href="/scan">
              <ScanLine className="hidden min-[370px]:block" aria-hidden />
              {t('scan')}
            </Link>
          </Button>
          <Button variant="outline" className="flex-1" asChild>
            <Link href="/shopping">{t('shopping')}</Link>
          </Button>
        </div>
      </div>
      <HomeShortcuts />
      {!empty && (
        <PhotoBrowser
          key={String(simple)}
          simple={simple}
          favorites={favorites.data?.items ?? []}
        />
      )}

      {empty && (
        <EditableOnly>
          <section className="rounded-lg bg-muted/60 p-4 text-sm sm:p-5">
            <h2 className="text-base font-semibold">{l('first')}</h2>
            <p className="mt-1 text-muted-foreground">{l('setup')}</p>
            <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 [&_a]:h-auto [&_a]:min-h-11 [&_a]:px-1 [&_a]:whitespace-normal">
              <WelcomeSetupButton />
              <div className="flex flex-wrap items-center gap-x-3">
                <Button variant="ghost" asChild>
                  <Link href="/collaboration">{l('family')}</Link>
                </Button>
                <Button variant="ghost" asChild>
                  <Link href="/locations">{l('room')}</Link>
                </Button>
              </div>
            </div>
          </section>
        </EditableOnly>
      )}
      {!simple && !!favorites.data?.items.length && (
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-1 text-sm text-muted-foreground">
            {t('favorites')}
          </h2>
          {favorites.data.items.map((item) => (
            <Link
              key={item.id}
              href={`/items/${item.id}`}
              className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-md bg-muted px-3 text-sm hover:bg-accent"
            >
              <span className="truncate">{item.name}</span>
              <span className="max-w-[55%] [overflow-wrap:anywhere] tabular-nums">
                {item.quantity} {item.unit}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
