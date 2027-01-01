'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { toast } from 'sonner'

import { BlockError, BlockLoading } from '@/components/common/block-state'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { apiFetch } from '@/lib/api/client'
import { useApiErrorMessage } from '@/lib/api/use-api-error'
import { useItems } from '@/lib/hooks/use-items'
import { useAccessToken } from '@/lib/auth/use-auth'

const presets = [
  'travel',
  'camping',
  'moving',
  'kit',
  'baby',
  'pet',
  'school',
  'season',
  'vet',
] as const

export function Checklists() {
  const t = useTranslations('home')
  const [template, setTemplate] = useState<(typeof presets)[number]>('travel')
  const l = useTranslations('living')
  const [count, setCount] = useState('1')
  const [label, setLabel] = useState('')
  const [name, setName] = useState('')
  const [plan, setPlan] = useState(false)
  const [item, setItem] = useState('')
  const [due, setDue] = useState('')
  const [interval, setIntervalDays] = useState('90')
  const [filter, setFilter] = useState('')
  const custom = template === 'season' || template === 'vet'
  const base = custom ? l(template) : t(template)
  const title = name.trim() || base
  const standard = (custom ? l(`${template}Items`) : t(`${template}Items`)).split('、')
  const moving = template === 'moving'
  const kit = template === 'kit'
  const max = moving ? 30 : 20
  const qty = Math.min(max, Math.max(0, Math.trunc(Number(count) || 0)))
  const entries = moving
    ? [
        ...standard.slice(0, 2),
        ...Array.from({ length: qty }, (_, i) =>
          l('stages')
            .split('、')
            .map((stage) =>
              l('boxStage', {
                box: (label.trim() || 'BOX') + '-' + String(i + 1).padStart(2, '0'),
                stage,
              }),
            ),
        ).flat(),
      ]
    : kit
      ? [
          ...Array.from({ length: qty }, (_, i) =>
            standard.slice(0, 2).map((entry) => l('kitFor', { n: i + 1, entry })),
          ).flat(),
          ...standard.slice(2),
        ]
      : template === 'season' && label.trim()
        ? standard.map((e) => label.trim() + ' · ' + e)
        : standard
  const valid =
    (!(moving || kit) || (+count >= 1 && +count <= max && Number.isInteger(+count))) &&
    (!plan || (item && due && Number.isInteger(+interval) && +interval > 0 && +interval <= 3650))
  const token = useAccessToken()
  const qc = useQueryClient()
  const router = useRouter()
  const describe = useApiErrorMessage()
  const create = useMutation({
    mutationFn: async () =>
      (
        await apiFetch('/home/checklists', {
          accessToken: token,
          method: 'POST',
          body: JSON.stringify({
            title,
            entries,
            review: plan ? { item_id: item, due_on: due, interval_days: +interval } : null,
          }),
        })
      ).json() as Promise<string>,
    onSuccess: (id) => {
      void qc.invalidateQueries({ queryKey: ['lists'] })
      if (plan) void qc.invalidateQueries({ queryKey: ['home'] })
      router.push(`/lists/${id}`)
    },
    onError: (error) => toast.error(describe(error, t('failed'))),
  })
  return (
    <section className="min-w-0 space-y-3" aria-label={t('templates')}>
      <h2 className="flex min-h-11 items-center text-base font-semibold">{t('templates')}</h2>
      <div className="flex flex-wrap gap-2">
        {presets.map((p) => (
          <Button
            key={p}
            variant={p === template ? 'secondary' : 'ghost'}
            aria-pressed={p === template}
            disabled={create.isPending}
            onClick={() => {
              setTemplate(p)
              setLabel('')
              setCount('1')
              setName('')
              setPlan(false)
              setItem('')
            }}
          >
            {p === 'season' || p === 'vet' ? l(p) : t(p)}
          </Button>
        ))}
      </div>
      <label className="block text-sm">
        {l('planTitle')}
        <Input
          placeholder={base}
          maxLength={120}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {(moving || kit) && (
        <label className="flex items-center gap-2 text-sm">
          {l(moving ? 'boxCount' : 'personCount')}
          <Input
            type="number"
            min="1"
            max={max}
            className="w-24"
            value={count}
            onChange={(e) => setCount(e.target.value)}
          />
        </label>
      )}
      {(moving || template === 'season') && (
        <label className="block text-sm">
          {l(moving ? 'boxPrefix' : 'seasonSize')}
          <Input
            placeholder={moving ? 'BOX' : ''}
            maxLength={40}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </label>
      )}
      <ul className="grid max-h-60 list-inside list-disc gap-1 overflow-auto border-y py-3 text-sm sm:grid-cols-2">
        {entries.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <Checkbox checked={plan} onCheckedChange={(value) => setPlan(value === true)} />
        {l('repeatReview')}
      </label>
      {plan && (
        <div className="space-y-2 border-l-2 pl-3 text-sm">
          <p>{l('privateReview')}</p>
          <PrivateItem
            filter={filter}
            onFilter={(v) => {
              setFilter(v)
              setItem('')
            }}
            value={item}
            onSelect={setItem}
          />
          <label className="block">
            {l('planDate')}
            <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
          <label className="block">
            {l('reviewInterval')}
            <Input
              type="number"
              min="1"
              max="3650"
              value={interval}
              onChange={(e) => setIntervalDays(e.target.value)}
            />
          </label>
        </div>
      )}
      <Button onClick={() => create.mutate()} disabled={!valid || create.isPending}>
        {t('create')}
      </Button>
    </section>
  )
}

function PrivateItem({
  filter,
  onFilter,
  value,
  onSelect,
}: {
  filter: string
  onFilter: (v: string) => void
  value: string
  onSelect: (v: string) => void
}) {
  const t = useTranslations()
  const query = useItems({ ownerScope: 'private', q: filter, perPage: 25 })
  return (
    <>
      <Input
        type="search"
        aria-label={t('living.filter')}
        placeholder={t('living.filter')}
        value={filter}
        onChange={(e) => onFilter(e.target.value)}
      />
      {query.data === undefined ? (
        query.isError ? (
          <BlockError
            error={query.error}
            retrying={query.isFetching}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <BlockLoading rows={1} />
        )
      ) : !query.data.items.length ? (
        <p className="text-muted-foreground">{t('living.empty')}</p>
      ) : (
        <label className="block">
          {t('living.planSource')}
          <select
            className="mt-1 min-h-11 w-full rounded-md border border-input bg-background px-2 text-base sm:text-sm"
            value={value}
            onChange={(e) => onSelect(e.target.value)}
          >
            <option value="">{t('living.choose')}</option>
            {query.data.items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.location?.name ? `${i.name} · ${i.location.name}` : i.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}
export function ResetChecklist({ id }: { id: string }) {
  const t = useTranslations('home')
  const token = useAccessToken()
  const qc = useQueryClient()
  const describe = useApiErrorMessage()
  const reset = useMutation({
    mutationFn: () =>
      apiFetch('/home/checklists/' + id + '/reset', { accessToken: token, method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lists'] }),
    onError: (error) => toast.error(describe(error, t('failed'))),
  })
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" disabled={reset.isPending}>
          {t('reset')}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('resetTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('resetConfirm')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('keep')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => reset.mutate()}>{t('reset')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
