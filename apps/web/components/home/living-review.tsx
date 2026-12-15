'use client'
import type { components } from '@ims/api-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useFormatter, useTranslations } from 'next-intl'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { askItems } from '@/lib/api/ai-search'
import { apiFetch } from '@/lib/api/client'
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
    <div className="space-y-2 rounded-md bg-muted p-3">
      <h3 className="font-medium">{t('ai')}</h3>
      <p className="text-muted-foreground">{t('aiHint')}</p>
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
  const format = useFormatter()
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
    onSuccess: () => toast.success(t('living.saved')),
    onError: () => toast.error(t('living.failed')),
    onSettled: () => invalidateItemWorkflowSurfaces(qc),
  })
  return (
    <div className="space-y-4 rounded-lg border bg-card p-4 text-sm">
      <h2 className="text-base font-semibold">{t('living.review')}</h2>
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
      {kind === 'undo' && <p className="text-muted-foreground">{t('living.reviewHint')}</p>}
      {kind === 'idle' && (
        <label>
          {t('living.idle')}{' '}
          <select
            className="min-h-11 rounded-md border bg-background px-2"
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
      {query.isLoading ? (
        <p role="status">{t('home.loading')}</p>
      ) : query.isError ? (
        <Button onClick={() => void query.refetch()}>{t('home.retry')}</Button>
      ) : !rows.length ? (
        <p role="status" className="py-4 text-muted-foreground">
          {t('living.empty')}
        </p>
      ) : (
        <ul className="divide-y">
          {rows.map((row) => {
            const label = t(row.kind === 'trash' ? 'living.restore' : 'living.undoNow')
            return (
              <li
                className="flex min-h-14 items-center justify-between gap-3 py-2"
                key={row.movement ?? row.item_id}
              >
                <div className="min-w-0 break-words">
                  {row.kind === 'trash' ? (
                    row.name
                  ) : (
                    <Link className="font-medium underline" href={`/items/${row.item_id}`}>
                      {row.name}
                    </Link>
                  )}
                  {row.delta != null && (
                    <span className="ml-2 tabular-nums">
                      {row.delta > 0 ? '+' : ''}
                      {row.delta}
                    </span>
                  )}
                  <div className="text-xs text-muted-foreground">
                    {format.dateTime(new Date(row.at), {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      timeZone: 'Asia/Taipei',
                    })}
                  </div>
                </div>
                {!readOnly && (kind === 'undo' || kind === 'trash') && (
                  <Button
                    variant="outline"
                    disabled={change.isPending}
                    onClick={() => {
                      if (window.confirm(label + ' · ' + row.name + ' ' + (row.delta ?? '') + '?'))
                        change.mutate(row)
                    }}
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
      {!readOnly && (
        <details className="border-t pt-2">
          <summary className="cursor-pointer py-3 font-medium">{t('living.automation')}</summary>
          <p>{t('living.automationHint')}</p>
          <Link className="inline-flex min-h-11 items-center underline" href="/settings/webhooks">
            Webhooks
          </Link>
        </details>
      )}
    </div>
  )
}
