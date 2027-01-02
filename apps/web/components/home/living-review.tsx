'use client'
import type { components } from '@ims/api-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { toast } from 'sonner'
import { AiMark } from '@/components/ai/ai-mark'
import { BlockError, BlockLoading } from '@/components/common/block-state'
import { Button } from '@/components/ui/button'
import { askItems } from '@/lib/api/ai-search'
import { apiFetch } from '@/lib/api/client'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { formatDateTime } from '@/lib/format/date'
import { undoAdjustment } from '@/lib/api/inventory'
import { restoreItem } from '@/lib/api/items'
import { useAccessToken } from '@/lib/auth/use-auth'
import { useReadOnly } from '@/lib/auth/use-readonly'
import { invalidateItemWorkflowSurfaces } from '@/lib/hooks/use-items'

type Action = components['schemas']['Action']
function Advice({ ids }: { ids: string[] }) {
  const t = useTranslations('living')
  const token = useAccessToken()
  const ai = useMutation({ mutationFn: () => askItems(t('question'), ids.slice(0, 10), token) })
  return (
    <div className="space-y-2 border-t pt-3">
      <h3 className="flex items-center gap-1.5 font-medium">
        <AiMark />
        {t('ai')}
      </h3>
      <Button variant="outline" disabled={ai.isPending} onClick={() => ai.mutate()}>
        {t('ask')}
      </Button>
      {ai.data?.grounded ? (
        <div role="status">
          <p className="whitespace-pre-line">{ai.data.answer}</p>
          {ai.data.citations.map((c) => (
            <Link
              key={c.item_id}
              className="mr-2 inline-flex min-h-11 items-center underline"
              href={`/items/${c.item_id}`}
            >
              {c.name}
            </Link>
          ))}
        </div>
      ) : (
        (ai.isError || ai.data) && <p role="alert">{t('aiFailed')}</p>
      )}
    </div>
  )
}
export function LivingReview() {
  const t = useTranslations()
  const token = useAccessToken()
  const qc = useQueryClient()
  const locale = useLocale()
  const describe = useApiErrorMessage()
  const readOnly = useReadOnly()
  const [kind, select] = useState<Action['kind']>(readOnly ? 'low' : 'undo')
  const [days, setDays] = useState(90)
  const query = useQuery<Action[]>({
    queryKey: ['living', 'review', days],
    enabled: !!token,
    queryFn: async () =>
      (await apiFetch('/living/review?days=' + days, { accessToken: token })).json(),
  })
  const rows = query.data?.filter((row) => row.kind === kind) ?? []
  const change = useMutation({
    mutationFn: async (row: Action) => {
      if (row.movement) await undoAdjustment(row.item_id, row.movement, token)
      else if (row.kind === 'trash') await restoreItem(row.item_id, token)
    },
    onSuccess: (_result, row) =>
      toast.success(
        t(row.kind === 'trash' ? 'living.restored' : 'living.undoneStock', { name: row.name }),
      ),
    onError: (error) => toast.error(describe(error, t('living.failed'))),
    onSettled: () => invalidateItemWorkflowSurfaces(qc),
  })
  return (
    <section className="min-w-0 space-y-3 text-sm" aria-label={t('living.review')}>
      <h2 className="flex min-h-11 items-center text-base font-semibold">{t('living.review')}</h2>
      <div className="flex flex-wrap gap-1">
        {(['undo', 'trash', 'idle', 'low'] as const)
          .filter((k) => !readOnly || k === 'idle' || k === 'low')
          .map((k) => (
            <Button
              key={k}
              variant={kind === k ? 'secondary' : 'ghost'}
              aria-pressed={kind === k}
              onClick={() => select(k)}
            >
              {t('living.' + k)}
            </Button>
          ))}
      </div>
      {kind === 'idle' && (
        <label>
          {t('living.idle')}{' '}
          <select
            className="min-h-11 rounded-md border border-input bg-background px-2 text-base sm:text-sm"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            {[30, 90, 180, 365].map((n) => (
              <option value={n} key={n}>
                {t('living.idleDays', { n })}
              </option>
            ))}
          </select>
        </label>
      )}
      {query.data === undefined ? (
        query.isError ? (
          <BlockError
            error={query.error}
            retrying={query.isFetching}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <BlockLoading rows={3} />
        )
      ) : !rows.length ? (
        <p role="status" className="border-y py-4 text-muted-foreground">
          {t('living.empty')}
        </p>
      ) : (
        <ul className="divide-y border-y">
          {rows.map((row) => {
            const trash = row.kind === 'trash'
            const label = t(trash ? 'living.restore' : 'living.undoNow')
            return (
              <li
                className="flex min-h-14 items-center justify-between gap-3 py-2"
                key={row.movement ?? row.item_id}
              >
                <div className="min-w-0 break-words">
                  {row.kind === 'trash' ? (
                    row.name
                  ) : (
                    <Link
                      className="inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline"
                      href={`/items/${row.item_id}`}
                    >
                      {row.name}
                    </Link>
                  )}
                  {row.delta != null && (
                    <span className="ml-2 tabular-nums">
                      {row.delta > 0 ? '+' : ''}
                      {row.delta}
                    </span>
                  )}
                  <div className="-mt-2 text-xs text-muted-foreground">
                    {formatDateTime(row.at, locale, 'Asia/Taipei')}
                  </div>
                </div>
                {!readOnly && (kind === 'undo' || kind === 'trash') && (
                  <Button
                    variant="outline"
                    disabled={change.isPending}
                    aria-label={t(trash ? 'living.restoreNamed' : 'living.undoNamed', {
                      name: row.name,
                    })}
                    onClick={() => change.mutate(row)}
                  >
                    {label}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {!!rows.length && (kind === 'idle' || kind === 'low') && (
        <Advice
          key={kind + days + rows.map((r) => r.item_id).join()}
          ids={rows.map((r) => r.item_id)}
        />
      )}
    </section>
  )
}
