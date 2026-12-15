'use client'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useState, useRef } from 'react'
import { toast } from 'sonner'
import { LocationSelect } from '@/components/locations/location-select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ApiError } from '@/lib/api/client'
import { ReadAloud } from './read-aloud'
import { useAvailability } from '@/lib/hooks/use-availability'
import { adjustInventory, undoAdjustment } from '@/lib/api/inventory'
import { updateItem } from '@/lib/api/items'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useAccessToken } from '@/lib/auth/use-auth'
import { useReadOnly } from '@/lib/auth/use-readonly'
import { useGroups } from '@/lib/hooks/use-groups'
import { useItem, invalidateItemWorkflowSurfaces } from '@/lib/hooks/use-items'
import { usePendingItems } from '@/lib/offline/runtime'
import { useLocalSetting } from './device'

export function QuickRecord({
  id,
  initial,
  close,
}: {
  id: string
  initial?: { reason: 'use' | 'restock'; amount: number }
  close: () => void
}) {
  const t = useTranslations()
  const query = useItem(id)
  const item = query.data
  const stock = useAvailability(id)
  const available = stock.data?.available ?? item?.quantity ?? 0
  const owner = useAuthStore((s) => s.user?.id)
  const groups = useGroups()
  const token = useAccessToken()
  const readOnly = useReadOnly()
  const pending = usePendingItems().some((row) => row.item_id === id)
  const mine = !!owner && item?.owner_id === owner
  const editable =
    !pending &&
    !readOnly &&
    (mine || groups.data?.some((g) => g.id === item?.household_id && g.my_role !== 'viewer'))
  const qc = useQueryClient()
  const [preferred] = useLocalSetting('preferred', 'use')
  const [action, setAction] = useState(initial?.reason ?? preferred)
  const reason = action === 'move' && mine ? 'move' : action === 'restock' ? 'restock' : 'use'
  const [amount, setAmount] = useState(String(initial?.amount ?? 1))
  const [dest, setDest] = useState<number | null | undefined>()
  const [pack, setPack] = useState(false)
  const request = useRef({ signature: '', id: '' })
  const units = Number(amount) * (pack ? (item?.pack_size ?? 1) : 1)
  const save = useMutation({
    mutationFn: async () => {
      if (!item || !editable) throw Error()
      if (reason === 'move') {
        if (dest === undefined) throw Error()
        await updateItem(id, { location_id: dest }, token, item.updated_at)
      } else {
        const signature = JSON.stringify([id, reason, amount, pack])
        if (request.current.signature !== signature)
          request.current = { signature, id: crypto.randomUUID() }
        return await adjustInventory(
          id,
          {
            request_id: request.current.id,
            reason,
            amount: Number(amount),
            measure: pack ? 'pack' : 'unit',
          },
          token,
        )
      }
    },
    onSuccess: (movement) => {
      invalidateItemWorkflowSurfaces(qc)
      toast.success(
        t('living.saved'),
        movement
          ? {
              action: {
                label: t('living.undoNow'),
                onClick: async () => {
                  try {
                    await undoAdjustment(id, movement.id, token)
                    invalidateItemWorkflowSurfaces(qc)
                    toast.success(t('living.undoneStock'))
                  } catch {
                    toast.error(t('living.failed'))
                  }
                },
              },
            }
          : undefined,
      )
      close()
    },
    onError: () => {
      void query.refetch()
      void stock.refetch()
    },
  })
  const reserved =
    save.error instanceof ApiError &&
    (save.error.body as { detail?: string } | null)?.detail === 'quantity_reserved_by_loans'
  const invalid =
    reason === 'move'
      ? dest === undefined || dest === (item?.location?.id ?? null)
      : !Number.isSafeInteger(units) ||
        units < 1 ||
        (reason === 'restock' && units + (item?.quantity ?? 0) > 2147483647) ||
        !Number.isInteger(Number(amount)) ||
        (reason === 'use' && units > available)
  return (
    <div className="space-y-3 rounded-lg border bg-card p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{t('living.quick')}</h3>
        <Button variant="ghost" disabled={save.isPending} onClick={close}>
          {t('living.close')}
        </Button>
      </div>
      {item ? (
        <>
          <Link
            className="flex min-h-11 flex-wrap items-center justify-between gap-2 text-base font-medium underline"
            href={`/items/${id}`}
          >
            <span className="break-all">{item.name}</span>
            <span>
              {item.quantity} {item.unit}
            </span>
          </Link>
          <div className="flex flex-wrap items-center justify-between gap-1">
            <div className="min-w-0">
              <p className="break-words">
                {stock.data?.location || item.location?.path || t('living.missingPlace')}
              </p>
              {stock.data && (
                <>
                  <strong>{t('living.stockNow', { n: available, unit: item.unit ?? '' })}</strong>
                  {available !== stock.data.total && (
                    <p className="text-muted-foreground">
                      {t('living.splitStock', {
                        n: stock.data.total,
                        loan: stock.data.on_loan,
                        held: stock.data.reserved,
                      })}
                    </p>
                  )}
                </>
              )}
              {stock.isError && (
                <Button variant="outline" onClick={() => void stock.refetch()}>
                  {t('home.retry')}
                </Button>
              )}
            </div>
            <ReadAloud
              text={[
                item.name,
                stock.data?.location || item.location?.path || t('living.missingPlace'),
                stock.data
                  ? t('living.stockNow', { n: available, unit: item.unit ?? '' })
                  : item.quantity + ' ' + (item.unit ?? ''),
              ].join('。')}
            />
          </div>
          {editable ? (
            <fieldset disabled={save.isPending} className="space-y-3 min-w-0">
              <div className="flex flex-wrap gap-2">
                {(['use', 'restock', 'move'] as const)
                  .filter((k) => k !== 'move' || mine)
                  .map((k) => (
                    <Button
                      key={k}
                      variant={reason === k ? 'default' : 'outline'}
                      aria-pressed={reason === k}
                      onClick={() => setAction(k)}
                    >
                      {t('living.' + k)}
                    </Button>
                  ))}
              </div>
              {reason === 'move' ? (
                <LocationSelect
                  label={t('living.to')}
                  value={dest === undefined ? (item.location?.id ?? null) : dest}
                  onChange={setDest}
                />
              ) : (
                <>
                  <p className="text-muted-foreground">{t('living.quickNote')}</p>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2">
                      {t('living.qty')}
                      <Input
                        className="w-24"
                        type="number"
                        min="1"
                        step="1"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                      />
                    </label>
                    {(item.pack_size ?? 1) > 1 && (
                      <label className="flex min-h-11 items-center gap-2">
                        <input
                          type="checkbox"
                          className="size-5"
                          checked={pack}
                          onChange={(e) => setPack(e.target.checked)}
                        />
                        {t('living.pack')} × {item.pack_size}
                      </label>
                    )}
                    <strong className="tabular-nums">
                      {item.quantity} →{' '}
                      {invalid ? '—' : item.quantity + (reason === 'use' ? -units : units)}{' '}
                      {item.unit}
                    </strong>
                  </div>
                </>
              )}
              {reason !== 'move' && invalid && (
                <p role="status" className="text-destructive">
                  {t('living.badQuantity')}
                </p>
              )}
              <Button disabled={invalid || save.isPending} onClick={() => save.mutate()}>
                {t('living.matched')} · {t('living.' + reason)}
              </Button>
              {save.isError && (
                <p role="alert" className="text-destructive">
                  {t(
                    !navigator.onLine
                      ? 'living.blocked'
                      : reserved
                        ? 'living.reserved'
                        : 'living.failed',
                  )}
                </p>
              )}
            </fieldset>
          ) : (
            <Link href={`/items/${id}`} className="underline">
              {t('living.detailOnly')}
            </Link>
          )}
        </>
      ) : query.isError ? (
        <Button onClick={() => void query.refetch()}>{t('home.retry')}</Button>
      ) : (
        <p role="status">{t('home.loading')}</p>
      )}
    </div>
  )
}
