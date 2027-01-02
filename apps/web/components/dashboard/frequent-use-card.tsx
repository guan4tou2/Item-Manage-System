'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { useRef } from 'react'
import { toast } from 'sonner'

import { BlockError } from '@/components/common/block-state'
import { showUndoToast } from '@/components/common/undo-toast'
import { Button } from '@/components/ui/button'
import { adjustInventory, listFrequentUse, undoAdjustment, type FrequentUse } from '@/lib/api/inventory'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useAccessToken } from '@/lib/auth/use-auth'
import { useReadOnly } from '@/lib/auth/use-readonly'
import { formatQuantity } from '@/lib/format/quantity'
import { invalidateItemWorkflowSurfaces } from '@/lib/hooks/use-items'
import { cn } from '@/lib/utils'

import { DashboardSection, rowLink } from './section'

const KEY = ['inventory', 'frequent']

/** 家裡常取用的物品，按一下就記錄平常的量；沒有時整個區塊不出現（DESIGN.md §7.6）。 */
export function FrequentUseCard() {
  const t = useTranslations('frequentUse')
  const token = useAccessToken()
  const readOnly = useReadOnly()
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => listFrequentUse(token),
    enabled: token !== null && !readOnly,
  })
  // 剛開始用的家庭還沒有紀錄：讀取中不先佔位，免得標題閃一下又消失
  if (readOnly || (!query.isError && !query.data?.length)) return null
  return (
    <DashboardSection title={t('title')} data-testid="frequent-use-card">
      {query.data ? (
        <ul className="divide-y border-y">
          {query.data.map((row) => (
            <FrequentRow key={row.item_id} row={row} />
          ))}
        </ul>
      ) : (
        <BlockError error={query.error} retrying={query.isFetching} onRetry={() => void query.refetch()} />
      )}
    </DashboardSection>
  )
}

function FrequentRow({ row }: { row: FrequentUse }) {
  const t = useTranslations('frequentUse')
  const common = useTranslations('state')
  const locale = useLocale()
  const token = useAccessToken()
  const qc = useQueryClient()
  const describe = useApiErrorMessage()
  const amount = formatQuantity(row.amount, row.unit, locale)
  // 送出後沒收到回應時，再按一次沿用同一個編號，伺服器不會重複扣
  const request = useRef<{ id: string; amount: number } | null>(null)

  const undo = async (movementId: string) => {
    try {
      await undoAdjustment(row.item_id, movementId, token)
      toast.success(t('undone', { name: row.item_name }))
    } catch (error) {
      toast.error(describe(error))
    }
    invalidateItemWorkflowSurfaces(qc)
  }

  const use = useMutation({
    // 離線時馬上說明沒有記錄，不要等恢復連線後才自己送出
    networkMode: 'always',
    mutationFn: () => {
      if (request.current?.amount !== row.amount) request.current = { id: crypto.randomUUID(), amount: row.amount }
      return adjustInventory(
        row.item_id,
        { request_id: request.current.id, reason: 'use', amount: row.amount, measure: 'unit' },
        token,
      )
    },
    onSuccess: (movement) => {
      request.current = null
      // 先改畫面上的數量，馬上再按一次時看到的就是新的
      qc.setQueryData<FrequentUse[]>(KEY, (rows) =>
        rows?.map((old) => {
          if (old.item_id !== row.item_id) return old
          const available = Math.max(0, old.available + movement.delta)
          return { ...old, available, amount: Math.min(old.amount, available || old.amount) }
        }),
      )
      invalidateItemWorkflowSurfaces(qc)
      showUndoToast(t('recorded', { name: row.item_name, amount }), {
        undoLabel: common('undo'),
        onUndo: () => undo(movement.id),
      })
    },
    onError: () => void qc.invalidateQueries({ queryKey: KEY }),
  })

  return (
    <li className="py-1">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <Link href={`/items/${row.item_id}`} className={cn(rowLink, 'mx-0 flex-1 basis-40 px-0')}>
          <span className="min-w-0">
            <span className="block font-medium [overflow-wrap:anywhere]">{row.item_name}</span>
            <span className="block text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
              {row.available > 0
                ? t('left', { amount: formatQuantity(row.available, row.unit, locale) })
                : t('none')}
              {row.location && ` · ${row.location}`}
            </span>
          </span>
        </Link>
        {row.available > 0 && (
          <Button
            variant="outline"
            className="ml-auto max-w-full"
            aria-label={t('useLabel', { amount, name: row.item_name })}
            disabled={use.isPending}
            onClick={() => use.mutate()}
          >
            {t('use', { amount })}
          </Button>
        )}
      </div>
      {use.isError && (
        <p role="alert" className="pb-2 text-sm text-destructive">
          {describe(use.error)}
        </p>
      )}
    </li>
  )
}
