'use client'
import type { components } from '@ims/api-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { toast } from 'sonner'
import { BlockError, BlockLoading } from '@/components/common/block-state'
import { LocationSelect } from '@/components/locations/location-select'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { apiFetch } from '@/lib/api/client'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { type ItemRead, updateItem } from '@/lib/api/items'
import { useAccessToken } from '@/lib/auth/use-auth'
import { useItems, invalidateItemWorkflowSurfaces } from '@/lib/hooks/use-items'

export function HomeStorage() {
  const t = useTranslations()
  const token = useAccessToken()
  const qc = useQueryClient()
  const params = useSearchParams()
  const [name, setName] = useState('')
  const [place, setPlace] = useState(params.get('warehouse') ?? '')
  const [dest, setDest] = useState('')
  const [term, setTerm] = useState('')
  const [page, setPage] = useState(1)
  const houses = useQuery<components['schemas']['WarehouseRead'][]>({
    queryKey: ['warehouses'],
    enabled: !!token,
    queryFn: async () => (await apiFetch('/warehouses', { accessToken: token })).json(),
  })
  const options = houses.data ?? []
  const items = useItems({
    ownerScope: 'mine',
    warehouseId: place ? Number(place) : undefined,
    q: term.trim() || undefined,
    page,
    perPage: 6,
  })
  const describe = useApiErrorMessage()
  const failed = (error: unknown) => toast.error(describe(error, t('living.failed')))
  const [ask, setAsk] = useState<{ title: string; body: string; run: () => void } | null>(null)
  const refresh = () => {
    invalidateItemWorkflowSurfaces(qc)
    setPage(1)
  }
  const create = useMutation({
    mutationFn: async () =>
      (
        await apiFetch('/warehouses', {
          accessToken: token,
          method: 'POST',
          body: JSON.stringify({ name: name.trim() }),
        })
      ).json(),
    onSuccess: (house) => {
      setName('')
      setDest(String(house.id))
      refresh()
      toast.success(t('living.saved'))
    },
    onError: failed,
  })
  const transfer = useMutation({
    mutationFn: (item: ItemRead) =>
      updateItem(
        item.id,
        { warehouse_id: dest ? Number(dest) : null, location_id: null },
        token,
        item.updated_at,
      ),
    onSuccess: () => {
      refresh()
      toast.success(t('living.saved'))
    },
    onError: (error) => {
      refresh()
      failed(error)
    },
  })
  const [src, setSrc] = useState<number | null>(null)
  const [to, setTo] = useState<number | null>(null)
  const unpack = useMutation({
    mutationFn: async (): Promise<number> =>
      (
        await apiFetch('/living/unpack/' + src, {
          method: 'POST',
          accessToken: token,
          body: JSON.stringify({ destination: to }),
        })
      ).json(),
    onSuccess: (n) => {
      refresh()
      setSrc(null)
      toast.success(t('living.moved', { n }))
    },
    onError: failed,
  })
  const style =
    'mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-2 text-base sm:text-sm'
  const destination = options.find((h) => String(h.id) === dest)?.name ?? t('living.noHouse')
  return (
    <section className="min-w-0 space-y-3 text-sm" aria-label={t('living.house')}>
      <h2 className="flex min-h-11 items-center text-base font-semibold">{t('living.house')}</h2>
      <form method="post"
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) create.mutate()
        }}
      >
        <Input
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('living.newHouse')}
          aria-label={t('living.newHouse')}
        />
        <Button type="submit" className="shrink-0" disabled={!name.trim() || create.isPending}>
          {t('living.createHouse')}
        </Button>
      </form>
      {houses.data === undefined ? (
        houses.isError ? (
          <BlockError
            error={houses.error}
            retrying={houses.isFetching}
            onRetry={() => void houses.refetch()}
          />
        ) : (
          <BlockLoading rows={2} />
        )
      ) : (
        options.length > 0 && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <label className="min-w-0">
                {t('living.from')}
                <select
                  className={style}
                  value={place}
                  onChange={(e) => {
                    setPlace(e.target.value)
                    setPage(1)
                  }}
                >
                  <option value="">{t('living.allHomes')}</option>
                  {options.map((h) => (
                    <option key={h.id} value={h.id}>
                      {t('living.houseCount', { name: h.name, n: h.item_count })}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0">
                {t('living.to')}
                <select className={style} value={dest} onChange={(e) => setDest(e.target.value)}>
                  <option value="">{t('living.noHouse')}</option>
                  {options.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <Input
              type="search"
              placeholder={t('living.filter')}
              aria-label={t('living.filter')}
              value={term}
              onChange={(e) => {
                setTerm(e.target.value)
                setPage(1)
              }}
            />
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
            ) : !items.data.items.length ? (
              <p className="border-y py-4 text-muted-foreground">{t('living.empty')}</p>
            ) : (
              <ul className="divide-y border-y">
                {items.data.items.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <Link
                        className="flex min-h-11 items-center font-medium [overflow-wrap:anywhere] underline-offset-4 hover:underline"
                        href={`/items/${item.id}`}
                      >
                        {item.name}
                      </Link>
                      <span className="-mt-2 block text-muted-foreground">
                        {options.find((h) => h.id === item.warehouse_id)?.name ??
                          t('living.noHouse')}
                        {' · '}
                        {item.quantity}
                        {item.unit}
                      </span>
                    </div>
                    <Button
                      variant="outline"
                      className="shrink-0"
                      disabled={transfer.isPending || String(item.warehouse_id ?? '') === dest}
                      aria-label={t('living.transferNamed', { name: item.name })}
                      onClick={() =>
                        setAsk({
                          title: t('living.transferConfirm', { name: item.name, to: destination }),
                          body: t('living.transferHint'),
                          run: () => transfer.mutate(item),
                        })
                      }
                    >
                      {t('living.transfer')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {(page > 1 || (items.data?.total ?? 0) > 6) && (
              <div className="flex items-center justify-between">
                <Button
                  variant="outline"
                  disabled={page === 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {t('living.prev')}
                </Button>
                <span className="tabular-nums">{page}</span>
                <Button
                  variant="outline"
                  disabled={page * 6 >= (items.data?.total ?? 0)}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('living.next')}
                </Button>
              </div>
            )}
          </>
        )
      )}
      <div className="space-y-3 pt-4">
        <h3 className="text-base font-semibold">{t('living.unpack')}</h3>
        <p>{t('living.from')}</p>
        <LocationSelect label={t('living.from')} allowNone={false} value={src} onChange={setSrc} />
        <p>{t('living.to')}</p>
        <LocationSelect label={t('living.to')} value={to} onChange={setTo} />
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!src || src === to || unpack.isPending}
            onClick={() =>
              setAsk({
                title: t('living.confirm'),
                body: t('living.unpackHint'),
                run: () => unpack.mutate(),
              })
            }
          >
            {t('living.move')}
          </Button>
          <Button variant="outline" asChild>
            <Link href="/locations/labels">{t('living.labels')}</Link>
          </Button>
          {src && (
            <Button variant="outline" asChild>
              <Link href={`/locations/${src}/plan`}>{t('living.photo')}</Link>
            </Button>
          )}
        </div>
      </div>
      <AlertDialog open={ask !== null} onOpenChange={(open) => !open && setAsk(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ask?.title}</AlertDialogTitle>
            <AlertDialogDescription>{ask?.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('home.keep')}</AlertDialogCancel>
            <AlertDialogAction onClick={ask?.run}>{t('living.move')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
