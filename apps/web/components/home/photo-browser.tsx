'use client'
import { useTranslations } from 'next-intl'
import { formatQuantity } from '@/lib/format/quantity'
import Link from 'next/link'
import { useState } from 'react'
import { BlockEmpty, BlockError, BlockLoading } from '@/components/common/block-state'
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
  // 圖片格是可整塊點按的物件，保留邊框；沒有相片時以數量代替。
  return (
    <div className="space-y-3">
      {items.data === undefined ? (
        items.isError ? (
          <BlockError
            error={items.error}
            retrying={items.isFetching}
            onRetry={() => void items.refetch()}
          />
        ) : (
          <BlockLoading rows={3} />
        )
      ) : choices.length === 0 ? (
        <BlockEmpty>{t('living.empty')}</BlockEmpty>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {choices.map((i) => {
            const fallback = (
              <span className="flex h-24 w-full items-center justify-center rounded-md bg-muted p-2 text-center text-sm text-muted-foreground tabular-nums">
                <span className="line-clamp-3 [overflow-wrap:anywhere]">
                  {formatQuantity(i.quantity, i.unit)}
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
      <div
        className="flex flex-wrap items-center justify-between gap-2"
        hidden={(items.data?.total ?? 0) <= 12}
      >
        <Button variant="outline" onClick={() => setPage((p) => p - 1)} disabled={page === 1}>
          {t('living.prev')}
        </Button>
        <Link
          href="/items"
          className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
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
/** 看圖找物：收藏在前，點圖片看位置或記錄取用（DESIGN.md §7.7）。 */
export function PhotoBrowser() {
  const t = useTranslations('living')
  const favorites = useItems({ favorite: true, ownerScope: 'mine', perPage: 6 })
  return (
    <section className="min-w-0 space-y-2" aria-label={t('photoBrowse')}>
      <h2 className="text-base font-semibold">{t('photoBrowse')}</h2>
      <Gallery favorites={favorites.data?.items ?? []} />
    </section>
  )
}
