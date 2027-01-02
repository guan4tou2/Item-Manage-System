'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocale, useTranslations } from 'next-intl'

import { BlockEmpty, BlockError, BlockLoading } from '@/components/common/block-state'
import { EditableOnly } from '@/components/common/editable-only'
import { ListRow, RowList } from '@/components/common/list-row'
import { PageFrame, PageTitle } from '@/components/common/page-frame'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createStocktake, listStocktakes, type StocktakeRead } from '@/lib/api/stocktakes'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useAccessToken, useCurrentUser } from '@/lib/auth/use-auth'
import { formatDate, formatDateTime } from '@/lib/format/date'
import { useGroups } from '@/lib/hooks/use-groups'
import { useOnline } from '@/lib/offline/runtime'
import { listOfflineStocktakes, type OfflineStocktake } from '@/lib/offline/stocktake'

/** /stocktakes：開始一次盤點，或回到進行中的那一次。盤點本身在 /stocktakes/[id]。 */
export function StocktakesList() {
  const t = useTranslations('stocktakes')
  const tf = useTranslations('familyPlus')
  const th = useTranslations('household')
  const locale = useLocale()
  const router = useRouter()
  const token = useAccessToken()
  const ownerId = useCurrentUser()?.id
  const online = useOnline()
  const queryClient = useQueryClient()
  const explain = useApiErrorMessage()
  const groups = useGroups()
  const writable = groups.data?.filter((row) => row.my_role !== 'viewer') ?? []
  const [name, setName] = useState('')
  const [household, setHousehold] = useState('')
  const [offlineSessions, setOfflineSessions] = useState<OfflineStocktake[]>([])

  const query = useQuery({
    queryKey: ['stocktakes'],
    queryFn: () => listStocktakes(token),
    enabled: token !== null && online,
  })

  useEffect(() => {
    if (!ownerId) return
    void listOfflineStocktakes(ownerId).then(setOfflineSessions).catch(() => {})
  }, [ownerId])

  // 離線時清單讀不到：這台裝置準備過的盤點仍然列出來，可以繼續記
  const rows = useMemo(() => {
    const live = query.data ?? []
    return [...live, ...offlineSessions.filter((row) => !live.some((s) => s.id === row.session.id)).map((row) => row.session)]
  }, [query.data, offlineSessions])

  const create = useMutation({
    mutationFn: () => createStocktake({
      // 不填名稱就用今天的日期，一按就能開始
      name: name.trim() || t('defaultName', { date: formatDate(new Date(), locale, 'Asia/Taipei') }),
      ...(household && { household_id: household }),
    }, token),
    onSuccess: (row) => {
      queryClient.setQueryData<StocktakeRead[]>(['stocktakes'], (old) => [row, ...(old ?? []).filter((s) => s.id !== row.id)])
      void queryClient.invalidateQueries({ queryKey: ['stocktakes'] })
      router.push(`/stocktakes/${row.id}` as never)
    },
  })

  return (
    <PageFrame>
      <PageTitle>{t('title')}</PageTitle>

      <EditableOnly>
        <form method="post"
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault()
            if (online && !create.isPending) create.mutate()
          }}
        >
          <div className="space-y-1 sm:min-w-56 sm:flex-1 lg:max-w-md">
            <Label htmlFor="stocktake-name" className="block">{t('nameLabel')}</Label>
            <Input id="stocktake-name" className="h-11" maxLength={120} value={name}
              placeholder={t('namePlaceholder')} onChange={(event) => setName(event.target.value)} />
          </div>
          {writable.length ? (
            <div className="space-y-1">
              <Label htmlFor="stocktake-household" className="block">{tf('countScope')}</Label>
              <select id="stocktake-household" value={household}
                className="block h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
                onChange={(event) => setHousehold(event.target.value)}>
                <option value="">{th('private')}</option>
                {writable.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select>
            </div>
          ) : null}
          <Button type="submit" disabled={!online || create.isPending}>
            {create.isPending ? t('starting') : t('start')}
          </Button>
        </form>
        {!online ? <p className="text-sm text-muted-foreground">{t('startNeedsConnection')}</p> : null}
        {create.isError ? <p role="alert" className="text-sm text-destructive">{explain(create.error, t('toast.createFailed'))}</p> : null}
      </EditableOnly>

      <section aria-labelledby="stocktake-sessions" className="space-y-2">
        <h2 id="stocktake-sessions" className="text-sm font-semibold">{t('sessionsTitle')}</h2>
        {online && query.isPending ? <BlockLoading rows={3} /> : null}
        {query.isError ? <BlockError error={query.error} onRetry={() => void query.refetch()} /> : null}
        {!query.isError && (!online || query.isSuccess) && rows.length === 0 ? <BlockEmpty>{t('emptySessions')}</BlockEmpty> : null}
        {rows.length ? (
          <RowList>
            {rows.map((row) => (
              <ListRow
                key={row.id}
                href={`/stocktakes/${row.id}`}
                title={row.name}
                subtitle={[
                  row.household_id ? groups.data?.find((group) => group.id === row.household_id)?.name : null,
                  row.status === 'open'
                    ? t('startedAt', { date: formatDateTime(row.started_at, locale, 'Asia/Taipei') })
                    : `${t(`status.${row.status}`)} · ${formatDate(row.completed_at ?? row.started_at, locale, 'Asia/Taipei')}`,
                ].filter(Boolean).join(' · ')}
                value={t('rowSummary', { count: row.item_count, diff: row.discrepancy_count })}
                badge={row.status === 'open' ? <Badge>{t('status.open')}</Badge> : undefined}
              />
            ))}
          </RowList>
        ) : null}
      </section>
    </PageFrame>
  )
}
