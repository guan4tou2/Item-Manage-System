'use client'
import { useTranslations } from 'next-intl'
import { Images } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { AuthImage } from '@/components/common/auth-image'
import type { ItemRead } from '@/lib/api/items'
import { useItems } from '@/lib/hooks/use-items'
import { QuickRecord } from './quick-record'

function Gallery({ favorites }: { favorites: ItemRead[] }) {
  const [id, setId] = useState('')
  const [page, setPage] = useState(1)
  const items = useItems({ perPage: 12, page })
  const t = useTranslations()
  const choices = [
    ...new Map(
      [...(page === 1 ? favorites : []), ...(items.data?.items ?? [])].map((i) => [i.id, i]),
    ).values(),
  ]
  if (id) return <QuickRecord id={id} close={() => setId('')} />
  return (
    <div className="space-y-3 py-3">
      <p className="text-sm text-muted-foreground">{t('living.galleryHint')}</p>
      {items.isLoading ? (
        <p role="status">{t('home.loading')}</p>
      ) : items.isError ? (
        <Button onClick={() => void items.refetch()}>{t('home.retry')}</Button>
      ) : choices.length === 0 ? (
        <p>{t('living.empty')}</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {choices.map((i) => {
            const fallback = (
              <span className="flex h-24 w-full items-center justify-center rounded-md bg-muted p-2 text-center text-sm text-muted-foreground tabular-nums">
                <span className="line-clamp-3 [overflow-wrap:anywhere]">
                  {i.quantity.toLocaleString('en-US')} {i.unit}
                </span>
              </span>
            )
            return (
              <button
                key={i.id}
                className="flex min-w-0 flex-col rounded-lg border bg-card p-2 text-left transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                onClick={() => setId(i.id)}
              >
                {i.image_id ? (
                  <AuthImage
                    imageId={i.image_id}
                    alt=""
                    className="h-24 w-full rounded-md object-contain"
                    placeholder={fallback}
                    fallback={fallback}
                  />
                ) : (
                  fallback
                )}
                <strong
                  className="mt-2 line-clamp-2 max-w-full font-medium [overflow-wrap:anywhere]"
                  title={i.name}
                >
                  {i.name}
                </strong>
                <span className="line-clamp-2 max-w-full text-sm [overflow-wrap:anywhere] text-muted-foreground">
                  {i.location?.path ?? i.location?.name ?? t('living.missingPlace')}
                </span>
              </button>
            )
          })}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="outline" onClick={() => setPage((p) => p - 1)} disabled={page === 1}>
          {t('living.prev')}
        </Button>
        <Link href="/items" className="inline-flex min-h-11 items-center underline">
          {t('living.galleryNext')}
        </Link>
        <Button
          variant="outline"
          onClick={() => setPage((p) => p + 1)}
          disabled={page * 12 >= (items.data?.total ?? 0)}
        >
          {t('living.next')}
        </Button>
      </div>
    </div>
  )
}
export function PhotoBrowser({ favorites, simple }: { favorites: ItemRead[]; simple: boolean }) {
  const [opened, setOpened] = useState(simple)
  const t = useTranslations('living')
  return (
    <details
      className="group min-w-0 rounded-md bg-muted/50 px-3 open:pb-3"
      open={opened}
      onToggle={(e) => setOpened(e.currentTarget.open)}
    >
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium marker:text-muted-foreground hover:text-primary">
        <Images className="mx-2 inline size-4 text-muted-foreground" aria-hidden />
        {t('photoBrowse')}
      </summary>
      {opened && <Gallery favorites={favorites} />}
    </details>
  )
}
