'use client'
import type { components } from '@ims/api-types'
import { formatQuantity } from '@/lib/format/quantity'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { apiFetch } from '@/lib/api/client'
import { getItem } from '@/lib/api/items'
import { useAccessToken } from '@/lib/auth/use-auth'
import { invalidateItemWorkflowSurfaces } from '@/lib/hooks/use-items'

export function UseSupply({ record }: { record: components['schemas']['Record'] }) {
  const t = useTranslations()
  const token = useAccessToken()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [selected, select] = useState('')
  const [amount, setAmount] = useState('1')
  const parts = useQuery({
    queryKey: ['living', 'parts', record.item_id],
    enabled: open && !!token,
    queryFn: async () => {
      const file: components['schemas']['FileRead'] = await (
        await apiFetch('/living/assets/' + record.item_id, { accessToken: token })
      ).json()
      const list = await Promise.allSettled(
        (file.data.linked ?? []).map((id) => getItem(id, token)),
      )
      return list.flatMap((row) => (row.status === 'fulfilled' ? [row.value] : []))
    },
  })
  const part = parts.data?.find((p) => p.id === selected)
  const usePart = useMutation({
    mutationFn: () =>
      apiFetch('/home/maintenance/' + record.id + '/use', {
        accessToken: token,
        method: 'POST',
        body: JSON.stringify({ supply_id: selected, amount: Number(amount) }),
      }),
    onSuccess: () => toast.success(t('living.partConsumed')),
    onError: () => toast.error(t('living.cannotUse')),
    onSettled: () => invalidateItemWorkflowSurfaces(qc),
  })
  return (
    <details
      className="w-full rounded-md border px-3"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer py-3 font-medium">{t('living.pickUse')}</summary>
      {open && (
        <div className="space-y-2 pb-3">
          {parts.isLoading ? (
            <p role="status">{t('home.loading')}</p>
          ) : parts.isError ? (
            <Button onClick={() => void parts.refetch()}>{t('home.retry')}</Button>
          ) : !parts.data?.length ? (
            <p>{t('living.supplyMissing')}</p>
          ) : (
            <>
              <label className="block">
                {t('living.part')}
                <select
                  className="block min-h-11 w-full rounded border bg-background"
                  value={selected}
                  onChange={(e) => select(e.target.value)}
                >
                  <option value="">{t('living.choose')}</option>
                  {parts.data.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {formatQuantity(p.quantity, p.unit)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2">
                {t('living.qty')}
                <Input
                  type="number"
                  min="1"
                  step="1"
                  max={part?.quantity}
                  className="w-20"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
                {part?.unit}
              </label>
              <p>{t('living.supplyNotice')}</p>
              <Button
                disabled={
                  !part ||
                  !Number.isInteger(+amount) ||
                  +amount < 1 ||
                  +amount > part.quantity ||
                  usePart.isPending
                }
                onClick={() => usePart.mutate()}
              >
                {t('living.confirmUsage')} {part && +amount > 0 ? amount + ' ' + part.unit : ''}
              </Button>
            </>
          )}
        </div>
      )}
    </details>
  )
}
