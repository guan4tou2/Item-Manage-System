'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocale, useTranslations } from 'next-intl'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'

import { BlockError } from '@/components/common/block-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  getDailyUse,
  removeDailyUse,
  saveDailyUse,
  type DailyUse as Plan,
  type DailyUseInput,
} from '@/lib/api/daily-use'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useAccessToken } from '@/lib/auth/use-auth'
import { formatDate } from '@/lib/format/date'
import { formatQuantity } from '@/lib/format/quantity'

import { blankPerson, PeopleFields, PeopleList, type PersonDraft } from './daily-use-people'

interface StockItem {
  id: string
  quantity: number
  unit?: string
}

/**
 * 每天固定用多少，以及大約哪天用完（保健品、飼料、隱形眼鏡）。
 * 沒設定時只有一顆按鈕，不佔物品頁的版面；估算不會改動物品數量。
 */
export function DailyUse({ item, editable }: { item: StockItem; editable: boolean }) {
  const t = useTranslations('dailyUse')
  const tf = useTranslations('inventory')
  const locale = useLocale()
  const token = useAccessToken()
  const qc = useQueryClient()
  const describe = useApiErrorMessage()
  const [editing, setEditing] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const query = useQuery({
    queryKey: ['items', item.id, 'daily-use'],
    queryFn: () => getDailyUse(item.id, token),
    enabled: token !== null,
  })
  const close = () => {
    setEditing(false)
    // 表單收起後焦點回到打開它的按鈕
    requestAnimationFrame(() => opener.current?.focus())
  }
  const refresh = () => qc.invalidateQueries({ queryKey: ['stats'] })
  const save = useMutation({
    mutationFn: (body: DailyUseInput) => saveDailyUse(item.id, body, token),
    onSuccess: (plan) => {
      qc.setQueryData(['items', item.id, 'daily-use'], plan)
      toast.success(t('saved'))
      close()
      return refresh()
    },
  })
  const remove = useMutation({
    mutationFn: () => removeDailyUse(item.id, token),
    onSuccess: () => {
      qc.setQueryData(['items', item.id, 'daily-use'], null)
      toast.success(t('removed'))
      close()
      return refresh()
    },
  })
  const plan = query.data ?? null

  if (query.data === undefined) {
    return query.isError ? (
      <BlockError message={t('loadFailed')} error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
    ) : null
  }
  if (!plan && (!editable || (item.quantity === 0 && !editing))) return null

  const amount = (value: number, unit: string) => formatQuantity(value, unit, locale)
  const failure = save.error ?? remove.error
  const people = plan?.people.length ? plan.people : null
  const unit = item.unit?.trim() || tf('actions.baseUnit')
  return (
    <section aria-label={t('title')} className="space-y-2">
      {plan ? (
        <div className="space-y-1" data-testid="daily-use">
          <p className="font-medium tabular-nums">
            {item.quantity === 0
              ? t('outOfStock')
              : plan.days_left === 0
                ? plan.first_out ? t('people.finished', { name: plan.first_out }) : t('finished')
                : t(people ? 'people.buyBefore' : 'runsOut', { date: formatDate(plan.runs_out_on, locale), days: plan.days_left })}
          </p>
          <p className="text-sm tabular-nums text-muted-foreground">
            {people
              ? plan.spares
                ? t('people.spares', { amount: amount(plan.spares, unit) })
                : t('people.noSpares')
              : t('basis', {
                  perDay: amount(plan.per_day, plan.dose_unit),
                  left: amount(plan.remaining, plan.dose_unit),
                })}
          </p>
          {plan.unfinished ? (
            <p className="text-sm tabular-nums text-warning">
              {t('unfinished', {
                date: formatDate(plan.unfinished.expiry_date, locale),
                amount: amount(plan.unfinished.amount, plan.dose_unit),
              })}
            </p>
          ) : null}
          {people && item.quantity > 0 && !editing ? (
            <PeopleList itemId={item.id} plan={plan} unit={unit} editable={editable} />
          ) : null}
        </div>
      ) : null}
      {editable && !editing ? (
        <Button
          ref={opener}
          type="button"
          variant="outline"
          onClick={() => {
            save.reset()
            remove.reset()
            setEditing(true)
          }}
        >
          {t(plan ? 'update' : 'set')}
        </Button>
      ) : null}
      {editable && editing ? (
        <DailyUseForm
          item={item}
          plan={plan}
          busy={save.isPending || remove.isPending}
          error={failure ? describe(failure, t('saveFailed')) : null}
          onSave={save.mutate}
          onRemove={() => remove.mutate()}
          onCancel={close}
        />
      ) : null}
    </section>
  )
}

function DailyUseForm({ item, plan, busy, error, onSave, onRemove, onCancel }: {
  item: StockItem
  plan: Plan | null
  busy: boolean
  error: string | null
  onSave: (body: DailyUseInput) => void
  onRemove: () => void
  onCancel: () => void
}) {
  const t = useTranslations('dailyUse')
  const tf = useTranslations('inventory')
  const locale = useLocale()
  const id = useId()
  const stockUnit = item.unit?.trim() || tf('actions.baseUnit')
  // 不預填 1：直接打 2 會變成 12
  const [perDay, setPerDay] = useState(plan && !plan.people.length ? String(plan.per_day) : '')
  const [doseUnit, setDoseUnit] = useState(plan?.dose_unit ?? t('defaultUnit'))
  const [unitAmount, setUnitAmount] = useState(plan ? String(plan.unit_amount) : '')
  const [remaining, setRemaining] = useState(plan && !plan.people.length ? String(plan.remaining) : '')
  const [own, setOwn] = useState(Boolean(plan?.people.length))
  const [people, setPeople] = useState<PersonDraft[]>(() => plan?.people.length
    ? plan.people.map((person) => ({
        key: person.id, name: person.name, perDay: String(person.per_day),
        remaining: String(Math.min(person.remaining, plan.unit_amount)),
      }))
    : [blankPerson()])
  // 數量本身就用同一個單位計（例如都是「粒」）：不必再問 1 粒有幾粒
  const same = doseUnit.trim() !== '' && doseUnit.trim() === stockUnit
  const each = same ? 1 : Number(unitAmount)
  const full = each > 0 ? item.quantity * each : null
  // 以粒計的東西沒有「一罐」可以分
  const byPerson = own && !same
  const holding = people.filter((person) => person.remaining === '' || Number(person.remaining) > 0).length

  return (
    <form
      method="post"
      className="grid gap-3 border-t pt-3 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (busy || full === null) return
        if (byPerson) {
          if (holding > item.quantity) return
          onSave({
            dose_unit: doseUnit.trim(),
            unit_amount: each,
            people: people.map((person) => ({
              name: person.name.trim(), per_day: Number(person.perDay),
              remaining: person.remaining === '' ? each : Number(person.remaining),
            })),
          })
          return
        }
        onSave({
          per_day: Number(perDay),
          dose_unit: doseUnit.trim(),
          unit_amount: each,
          remaining: remaining === '' ? full : Number(remaining),
        })
      }}
    >
      {same ? null : (
        <RadioGroup
          className="sm:col-span-2"
          aria-label={t('people.how')}
          value={own ? 'own' : 'shared'}
          onValueChange={(value) => setOwn(value === 'own')}
        >
          {(['shared', 'own'] as const).map((way) => (
            <div key={way} className="flex min-h-11 items-center gap-3">
              <RadioGroupItem id={`${id}-${way}`} value={way} />
              <Label htmlFor={`${id}-${way}`} className="font-normal">{t(`people.${way}`, { unit: stockUnit })}</Label>
            </div>
          ))}
        </RadioGroup>
      )}
      <div className="space-y-2">
        <Label htmlFor={`${id}-unit`}>{t('doseUnit')}</Label>
        <Input id={`${id}-unit`} required maxLength={32} aria-describedby={`${id}-unit-hint`}
          value={doseUnit} onChange={(event) => setDoseUnit(event.target.value)} />
        <p id={`${id}-unit-hint`} className="text-sm text-muted-foreground">{t('doseUnitHint')}</p>
      </div>
      {same ? null : (
        <div className="space-y-2">
          <Label htmlFor={`${id}-each`}>{t('unitAmount', { stock: stockUnit, dose: doseUnit.trim() || t('defaultUnit') })}</Label>
          <Input id={`${id}-each`} type="number" inputMode="numeric" required min={1} max={100000} className="tabular-nums"
            value={unitAmount} onChange={(event) => setUnitAmount(event.target.value)} />
        </div>
      )}
      {byPerson ? (
        <PeopleFields rows={people} onChange={setPeople} unit={stockUnit} doseUnit={doseUnit.trim() || t('defaultUnit')}
          each={each > 0 ? each : null} stock={item.quantity} />
      ) : (
        <>
          <div className="space-y-2">
            <Label htmlFor={`${id}-per-day`}>{t('perDay')}</Label>
            <Input id={`${id}-per-day`} type="number" inputMode="decimal" required autoFocus
              min={0.01} max={10000} step="any" className="tabular-nums" aria-describedby={`${id}-per-day-hint`}
              value={perDay} onChange={(event) => setPerDay(event.target.value)} />
            <p id={`${id}-per-day-hint`} className="text-sm text-muted-foreground">{t('perDayHint')}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}-left`}>{t('remaining')}</Label>
            <Input id={`${id}-left`} type="number" inputMode="decimal" min={0} max={full ?? undefined} step="any"
              className="tabular-nums" aria-describedby={`${id}-left-hint`}
              value={remaining} onChange={(event) => setRemaining(event.target.value)} />
            <p id={`${id}-left-hint`} className="text-sm text-muted-foreground">
              {full === null ? t('remainingHint') : t('remainingHintFull', { amount: formatQuantity(full, doseUnit, locale) })}
            </p>
          </div>
        </>
      )}
      {error ? <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p> : null}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy}>{t('save')}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>{t('cancel')}</Button>
        {plan ? (
          <Button type="button" variant="ghost" className="ml-auto" disabled={busy} onClick={onRemove}>{t('remove')}</Button>
        ) : null}
      </div>
    </form>
  )
}
