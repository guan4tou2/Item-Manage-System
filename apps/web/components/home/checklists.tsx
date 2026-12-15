'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ListChecks } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { toast } from 'sonner'

import { useItems } from '@/lib/hooks/use-items'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { apiFetch } from '@/lib/api/client'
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
    onError: () => toast.error(t('failed')),
  })
  return (
    <section className="space-y-3 rounded-lg border bg-card p-4">
      <h2 className="flex items-center gap-2 font-semibold">
        <ListChecks className="size-4 text-primary" aria-hidden />
        {t('templates')}
      </h2>
      <p className="text-sm text-muted-foreground">{t('templateHint')}</p>
      <div className="flex flex-wrap gap-2">
        {presets.map((p) => (
          <Button
            key={p}
            variant={p === template ? 'secondary' : 'outline'}
            aria-pressed={p === template}
            className="aria-pressed:ring-1 aria-pressed:ring-primary"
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
      <ul className="grid max-h-60 list-inside list-disc gap-1 overflow-auto text-sm sm:grid-cols-2">
        {entries.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-5"
          checked={plan}
          onChange={(e) => setPlan(e.target.checked)}
        />
        {l('repeatReview')}
      </label>
      {plan && (
        <div className="space-y-2 rounded-md border p-3 text-sm">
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
      {query.isError ? (
        <Button onClick={() => void query.refetch()}>{t('home.retry')}</Button>
      ) : query.isLoading ? (
        <p>{t('home.loading')}</p>
      ) : !query.data?.items.length ? (
        <p>{t('living.empty')}</p>
      ) : (
        <label className="block">
          {t('living.planSource')}
          <select
            className="min-h-11 w-full rounded-md border bg-background"
            value={value}
            onChange={(e) => onSelect(e.target.value)}
          >
            <option value="">{t('living.choose')}</option>
            {query.data.items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} {i.location?.name}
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
  const reset = useMutation({
    mutationFn: () =>
      apiFetch('/home/checklists/' + id + '/reset', { accessToken: token, method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lists'] }),
    onError: () => toast.error(t('failed')),
  })
  return (
    <Button
      variant="outline"
      disabled={reset.isPending}
      onClick={() => {
        if (window.confirm(t('resetConfirm'))) reset.mutate()
      }}
    >
      {t('reset')}
    </Button>
  )
}
