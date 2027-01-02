'use client'

import type { components } from '@ims/api-types'
import { formatQuantity } from '@/lib/format/quantity'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, MapPin, Paperclip } from 'lucide-react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { toast } from 'sonner'

import { AuthImage } from '@/components/common/auth-image'
import { Button } from '@/components/ui/button'
import { formatDateTime } from '@/lib/format/date'
import { Input } from '@/components/ui/input'
import { ApiError, apiFetch } from '@/lib/api/client'
import { useUploadErrorMessage } from '@/lib/api/use-upload-error'
import { listItems } from '@/lib/api/items'
import { useAccessToken } from '@/lib/auth/use-auth'

type FileRead = components['schemas']['FileRead']
type Asset = FileRead['data']
type Event = components['schemas']['AssetEvent']
type Doc = components['schemas']['Attachment']
const eventKinds = [
  'repair',
  'service',
  'care',
  'sold',
  'donated',
  'scrapped',
  'lost',
  'found',
] as const
const selectStyle = 'block min-h-11 w-full rounded-md border bg-background px-3'
const assetKey = (id: string) => ['living', 'file', id]

export function AssetPanel({ id }: { id: string }) {
  const t = useTranslations()
  const token = useAccessToken()
  const [open, setOpen] = useState(false)
  // 儲存後編輯器會依新版本重新掛載，「已儲存」的狀態放在外層才留得住。
  const [saved, setSaved] = useState(false)
  const query = useQuery<FileRead>({
    queryKey: assetKey(id),
    enabled: open && !!token,
    queryFn: async () => (await apiFetch('/living/assets/' + id, { accessToken: token })).json(),
  })
  return (
    // 與物品頁其他收合列同一個樣式（一條分隔線、右側箭頭），不另外加卡片
    <details className="group border-t" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">{t('living.asset')}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" />
      </summary>
      {query.isError ? (
        <Button className="mb-4" onClick={() => void query.refetch()}>
          {t('home.retry')}
        </Button>
      ) : query.data ? (
        <AssetEditor
          key={id + query.data.version}
          id={id}
          file={query.data}
          saved={saved}
          onSaved={() => setSaved(true)}
        />
      ) : (
        <p role="status">{t('home.loading')}</p>
      )}
    </details>
  )
}

function AssetEditor({
  id,
  file,
  saved,
  onSaved,
}: {
  id: string
  file: FileRead
  saved: boolean
  onSaved: () => void
}) {
  const t = useTranslations('living')
  const uploadRejected = useUploadErrorMessage()
  const locale = useLocale()
  const token = useAccessToken()
  const qc = useQueryClient()
  const [draft, setDraft] = useState<Asset>(file.data)
  const [term, setTerm] = useState('')
  const [category, setCategory] = useState<Doc['kind']>('receipt')
  const [adding, setAdding] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [today] = useState(() => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10))
  const events = draft.events ?? []
  const files = draft.files ?? []
  const linked = draft.linked ?? []
  const patch = (data: Partial<Asset>) => {
    setDraft((old) => ({ ...old, ...data }))
    setDirty(true)
    if (save.isError) save.reset()
  }
  const search = useQuery({
    queryKey: ['items', 'supplies', term],
    queryFn: () => listItems({ ownerScope: 'mine', q: term, perPage: 8 }, token),
    enabled: !!term.trim() && !!token,
  })
  const save = useMutation({
    mutationFn: () =>
      apiFetch('/living/assets/' + id, {
        accessToken: token,
        method: 'PUT',
        body: JSON.stringify({ version: file.version, data: draft }),
      }),
    // 結果寫在儲存列上，不用 toast：手機上 toast 出現的位置就是這條固定列。
    onSuccess: () => {
      onSaved()
      return qc.invalidateQueries({ queryKey: assetKey(id) })
    },
  })
  const saveError = save.isError
    ? t(save.error instanceof ApiError && save.error.status === 409 ? 'conflict' : 'failed')
    : null
  async function attach(f: File) {
    setAdding(true)
    try {
      const fd = new FormData()
      fd.append('file', f)
      const image_id: string = await (
        await apiFetch('/living/attachments', { accessToken: token, method: 'POST', body: fd })
      ).json()
      patch({ files: [...files, { image_id, name: f.name, kind: category }] })
    } catch (error) {
      toast.error(uploadRejected(error) ?? t('failed'))
    } finally {
      setAdding(false)
    }
  }
  async function download(doc: Doc) {
    try {
      const blob = await (await apiFetch('/images/' + doc.image_id, { accessToken: token })).blob()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = doc.name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10000)
    } catch {
      toast.error(t('failed'))
    }
  }
  return (
    <fieldset disabled={save.isPending || adding} className="space-y-5 min-w-0 pb-4 text-sm">
      <p className="text-muted-foreground">{t('private')}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(
          [
            'brand',
            'model',
            'serial',
            'store',
            'bought',
            'supplies',
            'compatibility',
            'contact',
          ] as const
        ).map((k) => (
          <label key={k} className="space-y-1 min-w-0">
            {t(k)}
            <Input
              type={k === 'bought' ? 'date' : 'text'}
              maxLength={
                k === 'brand'
                  ? 80
                  : k === 'supplies'
                    ? 300
                    : k === 'compatibility'
                      ? 200
                      : k === 'contact'
                        ? 160
                        : 120
              }
              value={draft[k] ?? ''}
              onChange={(e) =>
                patch({ [k]: k === 'bought' && !e.target.value ? null : e.target.value })
              }
            />
          </label>
        ))}
        <label className="space-y-1">
          {t('purchaseTotal')}
          <Input
            type="number"
            step="0.01"
            min="0"
            max="999999999.99"
            defaultValue={file.data.purchase_total == null ? '' : file.data.purchase_total / 100}
            onChange={(e) =>
              patch({
                purchase_total:
                  e.target.value === '' ? null : Math.round(Number(e.target.value) * 100),
              })
            }
          />
        </label>
      </div>
      <div className="space-y-2">
        <label>
          {t('link')}
          <Input
            type="search"
            placeholder={t('filter')}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
        </label>
        {term &&
          search.data?.items
            .filter((i) => i.id !== id && !linked.includes(i.id))
            .map((i) => (
              <Button
                key={i.id}
                variant="outline"
                className="max-w-full"
                onClick={() => {
                  patch({ linked: [...linked, i.id] })
                  setTerm('')
                }}
              >
                <span className="truncate">
                  {i.name} · {formatQuantity(i.quantity, i.unit, locale)}
                </span>
              </Button>
            ))}
        {linked.map((target) => (
          <Supply
            key={target}
            id={target}
            remove={() => patch({ linked: linked.filter((v) => v !== target) })}
          />
        ))}
      </div>
      <div className="space-y-2 border-t pt-4">
        <h3 className="font-semibold">{t('locate')}</h3>
        {file.last_move && (
          <p>
            {t('lastMove')} · {formatDateTime(file.last_move, locale)}
          </p>
        )}
        {file.last_used && (
          <p>
            {t('lastUse')} · {file.last_user} · {formatDateTime(file.last_used, locale)}
          </p>
        )}
        {file.place && (
          <Link
            href={`/locations/${file.place}/plan`}
            className="inline-flex min-h-11 items-center text-primary underline"
          >
            {t('photoLink')}
          </Link>
        )}
        {!file.place && <p className="text-muted-foreground">{t('room')}</p>}
        {file.photo && (
          <>
            <p>{t('pin')}</p>
            <button
              type="button"
              aria-label={t('pinLabel')}
              className="relative block max-w-full"
              onClick={(event) => {
                const b = event.currentTarget.getBoundingClientRect()
                patch({
                  location_id: file.place,
                  pin:
                    event.detail === 0
                      ? [0.5, 0.5]
                      : [(event.clientX - b.left) / b.width, (event.clientY - b.top) / b.height],
                })
              }}
            >
              <AuthImage
                imageId={file.photo}
                className="block max-h-80 max-w-full"
                alt={t('photo')}
              />
              {draft.pin && (
                <MapPin
                  aria-hidden
                  className="absolute size-7 -translate-x-1/2 -translate-y-full fill-primary text-background"
                  style={{ left: draft.pin[0] * 100 + '%', top: draft.pin[1] * 100 + '%' }}
                />
              )}
            </button>
            {draft.pin && (
              <div className="flex flex-wrap items-center gap-3">
                {([0, 1] as const).map((i) => (
                  <label key={i}>
                    {i ? 'Y' : 'X'}{' '}
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(draft.pin![i] * 100)}
                      onChange={(e) => {
                        const pin: [number, number] = [...draft.pin!]
                        pin[i] = Number(e.target.value) / 100
                        patch({ pin })
                      }}
                    />
                  </label>
                ))}
                <Button variant="outline" onClick={() => patch({ pin: null })}>
                  {t('clearPin')}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      <div className="space-y-2 border-t pt-4">
        <h3 className="font-semibold">{t('file')}</h3>
        <p className="text-muted-foreground">{t('fileHint')}</p>
        <div className="grid gap-2 sm:grid-cols-[12rem_1fr]">
          <select
            aria-label={t('kind')}
            className={selectStyle}
            value={category}
            onChange={(e) => setCategory(e.target.value as Doc['kind'])}
          >
            {(['receipt', 'warranty', 'manual', 'other'] as const).map((k) => (
              <option key={k} value={k}>
                {t(k)}
              </option>
            ))}
          </select>
          <Input
            aria-label={t('file')}
            type="file"
            accept="image/png,image/webp,image/jpeg,image/gif,application/pdf"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void attach(f)
              e.target.value = ''
            }}
          />
        </div>
        {files.map((doc) => (
          <div className="flex items-center justify-between" key={doc.image_id}>
            <Button
              variant="link"
              className="min-w-0 justify-start px-0"
              onClick={() => void download(doc)}
            >
              <Paperclip aria-hidden />
              {t(doc.kind)} <span className="truncate">{doc.name}</span>
            </Button>
            <Button
              variant="ghost"
              onClick={() => patch({ files: files.filter((v) => v.image_id !== doc.image_id) })}
            >
              {t('remove')}
            </Button>
          </div>
        ))}
      </div>
      <div className="space-y-3 border-t pt-4">
        <div className="flex flex-wrap justify-between gap-2">
          <h3 className="font-semibold">{t('history')}</h3>
          <p>
            {t('cost')} ·{' '}
            {(
              events.filter((v) => v.kind === 'repair').reduce((a, b) => a + b.amount, 0) / 100
            ).toFixed(2)}
          </p>
        </div>
        <p className="font-medium">
          {t('ownedCost')} ·{' '}
          {(
            ((draft.purchase_total ?? 0) +
              events
                .filter((e) => ['repair', 'service', 'care'].includes(e.kind))
                .reduce((sum, e) => sum + e.amount, 0)) /
            100
          ).toFixed(2)}
        </p>
        <p className="text-muted-foreground">{t('costDefinition')}</p>
        <p className="text-muted-foreground">{t('journalHint')}</p>
        <form method="post"
          className="grid items-end gap-2 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault()
            const fd = new FormData(e.currentTarget)
            const entry: Event = {
              kind: fd.get('kind') as Event['kind'],
              day: String(fd.get('day')),
              amount: Math.round(Number(fd.get('amount')) * 100),
              note: String(fd.get('note')),
            }
            patch({ events: [entry, ...events] })
            e.currentTarget.reset()
          }}
        >
          <label>
            {t('kind')}
            <select className={selectStyle} name="kind">
              {eventKinds.map((k) => (
                <option key={k} value={k}>
                  {t(k)}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-0">
            {t('date')}
            <Input name="day" type="date" required defaultValue={today} />
          </label>
          <label>
            {t('amount')}
            <Input name="amount" type="number" step=".01" min={0} max={999999999.99} />
          </label>
          <label className="sm:col-span-2">
            {t('note')}
            <Input name="note" maxLength={300} />
          </label>
          <Button variant="outline" type="submit">
            {t('add')}
          </Button>
        </form>
        {events.map((v, index) => (
          <div className="flex items-center justify-between gap-2 border-t" key={index}>
            <p className="[overflow-wrap:anywhere]">
              {v.day} · {t(v.kind)} · {(v.amount / 100).toFixed(2)} {v.note}
            </p>
            <Button
              variant="ghost"
              onClick={() => patch({ events: events.filter((_, i) => i !== index) })}
            >
              {t('remove')}
            </Button>
          </div>
        ))}
      </div>
      <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] flex items-center justify-end gap-3 border-t bg-background py-2 lg:bottom-0">
        {saveError ? (
          <span role="alert" className="text-destructive">
            {saveError}
          </span>
        ) : (
          <span role="status" className="text-muted-foreground">
            {dirty ? t('unsaved') : saved ? t('saved') : ''}
          </span>
        )}
        <Button
          disabled={!dirty || save.isPending}
          aria-busy={save.isPending}
          onClick={() => save.mutate()}
        >
          {t('save')}
        </Button>
      </div>
    </fieldset>
  )
}

function Supply({ id, remove }: { id: string; remove: () => void }) {
  const t = useTranslations('living')
  const token = useAccessToken()
  const query = useQuery({
    queryKey: ['items', 'supply', id],
    queryFn: async () =>
      (await apiFetch('/items/' + id, { accessToken: token })).json() as Promise<{
        name: string
        quantity: number
        unit: string
      }>,
  })
  return (
    <div className="flex items-center justify-between gap-2">
      <Link className="truncate underline" href={`/items/${id}`}>
        {query.data
          ? `${query.data.name} · ${query.data.quantity} ${query.data.unit}`
          : query.isError
            ? t('supplyMissing')
            : '…'}
      </Link>
      <Button variant="ghost" onClick={remove}>
        {t('unlink')}
      </Button>
    </div>
  )
}
