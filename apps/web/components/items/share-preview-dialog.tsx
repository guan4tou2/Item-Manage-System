"use client"

import type { components } from "@ims/api-types"
import { formatQuantity } from "@/lib/format/quantity"
import { useQuery } from "@tanstack/react-query"
import { useLocale, useTranslations } from "next-intl"
import { useState } from "react"

import { AuthImage } from "@/components/common/auth-image"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { apiFetch, isApiError, NetworkError } from "@/lib/api/client"
import { useAccessToken } from "@/lib/auth/use-auth"
import { formatCurrency, type Currency } from "@/lib/format/currency"
import { useOnline } from "@/lib/offline/runtime"
import { usePreferences } from "@/lib/preferences/use-preferences"

export type SharePreviewRequest = components["schemas"]["SharePreviewRequest"]
export type SharePreview = components["schemas"]["SharePreviewRead"]
type SharedItem = components["schemas"]["SharedItemPreview"]

interface SharePreviewDialogProps {
  request: SharePreviewRequest | null
  offlineDraft?: SharePreview
  onClose: () => void
  onConfirm: (preview: SharePreview) => Promise<void> | void
  submitting?: boolean
  confirmation?: "share" | "create" | "close"
}

function SharedItemCard({ item, currency }: { item: SharedItem; currency: Currency }) {
  const t = useTranslations()
  const locale = useLocale()
  const fields = [
    [t("items.form.description"), item.description],
    [t("items.form.quantity"), formatQuantity(item.quantity, item.unit, locale)],
    [t("items.form.category"), item.category],
    [t("items.form.location"), item.location],
    [t("items.form.barcode"), item.barcode],
    [t("items.form.cost"), item.hide_cost ? t("sharePreview.hidden") : formatCurrency(item.cost, currency, locale)],
    [t("items.form.notes"), item.hide_notes ? t("sharePreview.hidden") : item.notes],
  ]
  return (
    <article className="min-w-0 space-y-3 rounded-md border p-3">
      <div>
        <h3 className="break-words font-semibold">{item.name}</h3>
        {item.owner_username ? <p className="text-xs text-muted-foreground">{t("sharePreview.sharedBy", { name: item.owner_username })}</p> : null}
      </div>
      {item.image_id ? <AuthImage imageId={item.image_id} alt={item.name} className="h-28 max-w-full rounded-sm border object-contain" /> : null}
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="whitespace-pre-wrap break-words tabular-nums">{value || "—"}</dd>
          </div>
        ))}
        {item.tags.length ? (
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">{t("items.form.tags")}</dt>
            <dd className="mt-1 flex flex-wrap gap-1">
              {item.tags.map((tag) => <Badge key={tag} variant="secondary">{tag}</Badge>)}
            </dd>
          </div>
        ) : null}
      </dl>
    </article>
  )
}

export function SharePreviewDialog(props: SharePreviewDialogProps) {
  return props.request ? <SharePreviewDialogContent {...props} request={props.request} /> : null
}

function SharePreviewDialogContent({
  request, offlineDraft, onClose, onConfirm, submitting = false, confirmation = "share",
}: SharePreviewDialogProps & { request: SharePreviewRequest }) {
  const t = useTranslations("sharePreview")
  const token = useAccessToken()
  const online = useOnline()
  const preferences = usePreferences()
  const [pending, setPending] = useState(false)
  const [changed, setChanged] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const preview = useQuery({
    queryKey: ["share-preview", request],
    enabled: Boolean(request && token && online),
    retry: false, gcTime: 0,
    queryFn: async (): Promise<SharePreview> => (
      await apiFetch("/share-preview", {
        method: "POST", accessToken: token, body: JSON.stringify(request),
        cache: "no-store",
      })
    ).json(),
  })
  const useLocal = Boolean(offlineDraft && (!online || preview.error instanceof NetworkError))
  const data = useLocal ? offlineDraft : preview.data
  const busy = submitting || pending

  function close() {
    if (busy) return
    setChanged(false)
    setSaveError(false)
    onClose()
  }

  async function confirm() {
    if (!data || busy || changed || (!useLocal && preview.isFetching)) return
    setPending(true)
    setSaveError(false)
    try {
      await onConfirm(data)
      setChanged(false)
    } catch (error) {
      if (isApiError(error) && error.status === 412) setChanged(true)
      else setSaveError(true)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={Boolean(request)} onOpenChange={(open) => { if (!open) close() }}>
      {request ? (
        <DialogContent
          overlayClassName="bg-background"
          className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl"
          // 還不知道是哪個家庭時不放說明文字（標題已經說明這是什麼）
          {...(data?.household_name ? {} : { "aria-describedby": undefined })}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            {data?.household_name ? (
              <DialogDescription>{t("audience", { household: data.household_name })}</DialogDescription>
            ) : null}
          </DialogHeader>
          {useLocal ? <p role="status" className="text-sm text-muted-foreground">{t("offline")}</p> : null}
          {changed ? (
            <div role="alert" className="space-y-2 text-sm text-destructive">
              <p>{t("changed")}</p>
              <Button type="button" variant="outline" onClick={async () => {
                const refreshed = await preview.refetch()
                if (refreshed.isSuccess) setChanged(false)
              }}>{t("refresh")}</Button>
            </div>
          ) : null}
          {saveError ? <p role="alert" className="text-sm text-destructive">{t("saveFailed")}</p> : null}
          {!useLocal && preview.isPending && online ? <Skeleton className="h-32" /> : null}
          {!useLocal && (preview.isError || !online) ? (
            <div role="alert" className="space-y-2 text-sm text-destructive">
              <p>{t("loadFailed")}</p>
              <Button type="button" variant="outline" disabled={!online || preview.isFetching} onClick={() => void preview.refetch()}>{t("retry")}</Button>
            </div>
          ) : null}
          {data && (useLocal || !preview.isError) ? (
            <div className="space-y-2">
              {data.items.map((item) => <SharedItemCard key={item.id ?? "draft"} item={item} currency={preferences.data?.currency ?? "TWD"} />)}
              <p className="text-sm text-muted-foreground">{t("sharedRecords")}</p>
            </div>
          ) : null}
          <DialogFooter>
            {confirmation !== "close" ? <Button type="button" variant="outline" disabled={busy} onClick={close}>{t("cancel")}</Button> : null}
            <Button type="button" disabled={!data || changed || busy || (!useLocal && (preview.isFetching || preview.isError))} onClick={() => void confirm()}>
              {t(confirmation)}
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
