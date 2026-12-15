'use client'

import { useFormatter, useTranslations } from 'next-intl'
import { useId, useState } from 'react'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const groups: Record<"mass" | "volume", Readonly<Record<string, number>>> = {
  mass: { g: 1, kg: 1000 },
  volume: { ml: 1, l: 1000, tsp: 5, tbsp: 15, cup: 240 },
}
type Dimension = keyof typeof groups
const selectClass = 'min-h-11 w-full rounded-md border border-input bg-background px-2 text-sm'

export function KitchenConverter() {
  const t = useTranslations('consolidate')
  const format = useFormatter()
  const id = useId()
  const [dimension, setDimension] = useState<Dimension>('volume')
  const [source, setSource] = useState('cup')
  const [destination, setDestination] = useState('ml')
  const [amount, setAmount] = useState('1')
  const units: Readonly<Record<string, number>> = groups[dimension]
  const converted = Number(amount) * (units[source] ?? NaN) / (units[destination] ?? NaN)
  return (
    <details className="rounded-lg border p-3">
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">{t('kitchen')}</summary>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="space-y-1 text-sm">
          {t('dimension')}
          <select className={selectClass} value={dimension} onChange={(event) => {
            const next = event.target.value as Dimension
            setDimension(next)
            setSource(next === 'mass' ? 'kg' : 'cup')
            setDestination(next === 'mass' ? 'g' : 'ml')
          }}>
            <option value="volume">{t('volume')}</option>
            <option value="mass">{t('mass')}</option>
          </select>
        </label>
        <div className="space-y-1">
          <Label htmlFor={id}>{t('amount')}</Label>
          <Input id={id} type="number" min={0} step="any" inputMode="decimal" value={amount}
            onChange={(event) => setAmount(event.target.value)} />
        </div>
        <label className="space-y-1 text-sm">
          {t('from')}
          <select className={selectClass} value={source} onChange={(event) => setSource(event.target.value)}>
            {Object.keys(units).map((key) => <option key={key} value={key}>{t(`units.${key}`)}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          {t('to')}
          <select className={selectClass} value={destination} onChange={(event) => setDestination(event.target.value)}>
            {Object.keys(units).map((key) => <option key={key} value={key}>{t(`units.${key}`)}</option>)}
          </select>
        </label>
      </div>
      <output className="my-2 block text-sm font-medium tabular-nums">
        {amount !== '' && Number.isFinite(converted) && converted >= 0
          ? `${format.number(converted, { maximumFractionDigits: 6 })} ${t(`units.${destination}`)}`
          : '—'}
      </output>
      {dimension === 'volume' && <p className="text-xs text-muted-foreground">{t('volumeBasis')}</p>}
    </details>
  )
}
