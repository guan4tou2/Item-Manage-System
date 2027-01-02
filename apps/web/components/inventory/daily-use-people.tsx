'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocale, useTranslations } from 'next-intl'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'

import { showUndoToast } from '@/components/common/undo-toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { listDailyUseNames, type DailyUse, type DailyUsePerson } from '@/lib/api/daily-use'
import { adjustInventory, undoAdjustment } from '@/lib/api/inventory'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useAccessToken } from '@/lib/auth/use-auth'
import { formatDate } from '@/lib/format/date'
import { formatQuantity } from '@/lib/format/quantity'
import { invalidateItemWorkflowSurfaces } from '@/lib/hooks/use-items'

/** 每個人開封中的那一罐；吃完一罐開新的時按一下，數量會一起扣掉。 */
export function PeopleList({ itemId, plan, unit, editable }: {
  itemId: string
  plan: DailyUse
  unit: string
  editable: boolean
}) {
  return (
    <ul className="mt-3 divide-y border-y">
      {plan.people.map((person) => (
        <PersonRow key={person.id} itemId={itemId} plan={plan} person={person} unit={unit} editable={editable} />
      ))}
    </ul>
  )
}

function PersonRow({ itemId, plan, person, unit, editable }: {
  itemId: string
  plan: DailyUse
  person: DailyUsePerson
  unit: string
  editable: boolean
}) {
  const t = useTranslations('dailyUse')
  const common = useTranslations('state')
  const locale = useLocale()
  const token = useAccessToken()
  const qc = useQueryClient()
  const describe = useApiErrorMessage()
  // 送出後沒收到回應時，再按一次沿用同一個編號，伺服器不會重複扣
  const request = useRef<string | null>(null)
  const amount = (value: number) => formatQuantity(value, plan.dose_unit, locale)

  const open = useMutation({
    networkMode: 'always',
    mutationFn: () => {
      request.current ??= crypto.randomUUID()
      return adjustInventory(
        itemId,
        { request_id: request.current, reason: 'use', daily_use_person_id: person.id },
        token,
      )
    },
    onSuccess: (movement) => {
      request.current = null
      invalidateItemWorkflowSurfaces(qc)
      showUndoToast(t('people.opened', { name: person.name, unit }), {
        undoLabel: common('undo'),
        onUndo: async () => {
          try {
            await undoAdjustment(itemId, movement.id, token)
            toast.success(t('people.undone'))
          } catch (error) {
            toast.error(describe(error))
          }
          invalidateItemWorkflowSurfaces(qc)
        },
      })
    },
    // 沒有備用的、名單改過：重新讀取後按鈕會跟著更新
    onError: () => void qc.invalidateQueries({ queryKey: ['items', itemId, 'daily-use'] }),
  })

  return (
    <li className="py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-48 text-sm tabular-nums">
          <p className="text-base font-medium [overflow-wrap:anywhere]">{person.name}</p>
          <p className={person.days_left === 0 ? 'text-warning' : undefined}>
            {person.days_left === 0
              ? t('people.out')
              : t('people.runsOut', { date: formatDate(person.runs_out_on, locale), days: person.days_left, unit })}
          </p>
          <p className="text-muted-foreground">
            {t('basis', { perDay: amount(person.per_day), left: amount(person.remaining) })}
          </p>
          {person.previous_finished && person.can_open ? (
            <p className="text-muted-foreground">{t('people.previousFinished', { unit })}</p>
          ) : null}
        </div>
        {editable && person.can_open ? (
          <Button
            type="button"
            variant="outline"
            className="ml-auto"
            aria-label={t('people.openFor', { name: person.name, unit })}
            disabled={open.isPending}
            onClick={() => open.mutate()}
          >
            {t('people.open', { unit })}
          </Button>
        ) : null}
      </div>
      {open.isError ? <p role="alert" className="pt-1 text-sm text-destructive">{describe(open.error)}</p> : null}
    </li>
  )
}

export interface PersonDraft {
  key: string
  name: string
  perDay: string
  remaining: string
}

export const blankPerson = (): PersonDraft => ({ key: crypto.randomUUID(), name: '', perDay: '', remaining: '' })

/** 誰在吃、一天多少、他那一罐還剩多少。沒分給人的就是備用。 */
export function PeopleFields({ rows, onChange, unit, doseUnit, each, stock }: {
  rows: PersonDraft[]
  onChange: (rows: PersonDraft[]) => void
  unit: string
  doseUnit: string
  /** 一罐有多少；還沒填時是 null。 */
  each: number | null
  stock: number
}) {
  const t = useTranslations('dailyUse')
  const locale = useLocale()
  const id = useId()
  const token = useAccessToken()
  const names = useQuery({
    queryKey: ['items', 'daily-use-names'],
    queryFn: () => listDailyUseNames(token),
    enabled: token !== null,
  })
  // 按「加一個人」後直接打名字
  const [added, setAdded] = useState(false)
  const change = (key: string, patch: Partial<PersonDraft>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  const holding = rows.filter((row) => row.remaining === '' || Number(row.remaining) > 0).length

  return (
    <div className="space-y-3 sm:col-span-2">
      <datalist id={`${id}-names`}>
        {names.data?.filter((name) => !rows.some((row) => row.name === name)).map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {rows.map((row, index) => (
        <fieldset key={row.key} className="grid gap-3 border-t pt-3 sm:grid-cols-3">
          <legend className="sr-only">{row.name || t('people.nth', { n: index + 1 })}</legend>
          <div className="space-y-2">
            <Label htmlFor={`${id}-${row.key}-name`}>{t('people.name')}</Label>
            <Input id={`${id}-${row.key}-name`} required maxLength={40} list={`${id}-names`} autoComplete="off"
              autoFocus={added && index === rows.length - 1}
              value={row.name} onChange={(event) => change(row.key, { name: event.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}-${row.key}-per-day`}>{t('perDay')}</Label>
            <Input id={`${id}-${row.key}-per-day`} type="number" inputMode="decimal" required min={0.01} max={10000}
              step="any" className="tabular-nums"
              value={row.perDay} onChange={(event) => change(row.key, { perDay: event.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}-${row.key}-left`}>{t('people.remaining', { unit })}</Label>
            <Input id={`${id}-${row.key}-left`} type="number" inputMode="decimal" min={0} max={each ?? undefined}
              step="any" className="tabular-nums" aria-describedby={`${id}-left-hint`}
              value={row.remaining} onChange={(event) => change(row.key, { remaining: event.target.value })} />
          </div>
          {rows.length > 1 ? (
            <Button type="button" variant="ghost" className="justify-self-start px-0 sm:col-span-3"
              aria-label={t('people.removeNth', { name: row.name || t('people.nth', { n: index + 1 }) })}
              onClick={() => onChange(rows.filter((other) => other.key !== row.key))}>
              {t('people.remove')}
            </Button>
          ) : null}
        </fieldset>
      ))}
      <p id={`${id}-left-hint`} className="text-sm text-muted-foreground">
        {each ? t('people.remainingHintFull', { unit, amount: formatQuantity(each, doseUnit, locale) }) : t('people.remainingHint', { unit })}
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {rows.length < 12 ? (
          <Button type="button" variant="outline" onClick={() => {
            setAdded(true)
            onChange([...rows, blankPerson()])
          }}>
            {t('people.add')}
          </Button>
        ) : null}
        <p role="status" className={holding > stock ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
          {holding > stock
            ? t('people.tooMany', { stock: formatQuantity(stock, unit, locale) })
            : t('people.spareCount', { amount: formatQuantity(stock - holding, unit, locale) })}
        </p>
      </div>
    </div>
  )
}
