"use client"

import { BackLink } from "@/components/common/back-link"
import { formatQuantity } from "@/lib/format/quantity"
import { BlockError, BlockLoading } from "@/components/common/block-state"
import { PageFrame, PageHeading } from "@/components/common/page-frame"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { useOfflineSync } from "@/components/offline/offline-status"
import { ViewerNotice } from "@/components/common/viewer-notice"
import { discardItemDraft } from "@/components/items/item-draft"
import { ItemForm, ItemFormMessageError, type ItemFormValues } from "@/components/items/item-form"
import { Button } from "@/components/ui/button"
import type { ItemRead, ItemUpdate } from "@/lib/api/items"
import {
  listCustomFields,
  listItemCustomValues,
  saveItemCustomValues,
} from "@/lib/api/customization"
import { isApiError } from "@/lib/api/client"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { useEnableBatches } from "@/lib/hooks/use-batches"
import { useCategories } from "@/lib/hooks/use-categories"
import { useItem, useUpdateItem } from "@/lib/hooks/use-items"
import { useLocations } from "@/lib/hooks/use-locations"
import { useTags } from "@/lib/hooks/use-tags"
import { useAuthStore } from "@/lib/auth/auth-store"
import { clearEditingPending, getEditingPending, offlineQueue, useOnline, usePendingItems } from "@/lib/offline/runtime"
import { shouldQueue } from "@/lib/offline/queue"
import { OfflineStorageError } from "@/lib/offline/storage"
import { updateBody } from "@/lib/offline/steps"

/** 412 的回應帶著伺服器目前的物品（RO-04）。 */
function conflictItem(error: unknown): ItemRead | null {
  if (!isApiError(error) || error.status !== 412) return null
  const detail = (error.body as { detail?: { code?: string; current?: ItemRead } } | null)?.detail
  return detail?.code === "item_modified" && detail.current ? detail.current : null
}

function formValuesOf(item: ItemRead, custom: ItemFormValues["custom_values"]): ItemFormValues {
  return {
    name: item.name,
    description: item.description ?? "",
    barcode: item.barcode ?? "",
    cost: item.cost ?? "",
    category_id: item.category?.id ?? null,
    location_id: item.location?.id ?? null,
    quantity: item.quantity,
    unit: item.unit,
    pack_size: item.pack_size,
    min_quantity: item.min_quantity,
    target_quantity: item.target_quantity,
    notes: item.notes ?? "",
    image_id: item.image_id ?? null,
    tag_names: item.tags.map((tag) => tag.name),
    custom_values: custom,
  }
}

/** 只留下使用者真的改過的欄位：沒送出的鍵伺服器不會動，別人剛改的內容就不會被蓋掉。 */
function changedOnly(next: ItemUpdate, initial: ItemUpdate): ItemUpdate {
  const before = initial as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(next).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key])),
  ) as ItemUpdate
}

export default function EditItemPage() {
  const t = useTranslations()
  const locale = useLocale()
  const router = useRouter()
  const params = useParams<{ id: string }>()
  const id = params?.id ?? ""
  const token = useAccessToken()
  const owner = useAuthStore((s) => s.user?.id)
  const online = useOnline()
  const pending = usePendingItems().find((row) => row.item_id === id && (row.kind === "update" || row.kind === "delete"))
  const [editing] = useState(() => {
    const row = getEditingPending(owner)
    return row?.kind === "update" && row.item_id === id ? row : null
  })
  useEffect(() => () => clearEditingPending(), [])
  const readOnly = useReadOnly()
  const queryClient = useQueryClient()
  const sync = useOfflineSync()
  const describe = useApiErrorMessage()
  const [trackingOverride, setTrackingOverride] = useState<boolean | null>(null)
  const item = useItem(id)
  // 表單載入當下的物品：比對「我改了什麼」與 If-Match 都以它為準，背景重新抓取不會換掉它
  const [base, setBase] = useState<ItemRead | null>(null)
  if (item.data && base === null) setBase(item.data)
  /** 衝突之後使用者決定照樣儲存時，改用伺服器目前的版本號。 */
  const [version, setVersion] = useState<string | null>(null)
  const [conflict, setConflict] = useState<ItemRead | null>(null)
  const [formKey, setFormKey] = useState(0)
  const update = useUpdateItem(id)
  const enableBatches = useEnableBatches(id)
  const cats = useCategories()
  const locs = useLocations()
  const tags = useTags()
  const customFields = useQuery({
    queryKey: ["customization", "custom-fields"],
    queryFn: () => listCustomFields(token),
    enabled: token !== null,
  })
  const customValues = useQuery({
    queryKey: ["items", id, "custom-values"],
    queryFn: () => listItemCustomValues(id, token),
    enabled: token !== null && !!id,
  })

  if (pending?.kind === "delete") {
    return <PageFrame width="form"><p role="status" className="text-sm text-muted-foreground">{t("offline.pendingDeletion")}</p><Link href="/items" className="inline-flex min-h-11 items-center text-primary underline">{t("viewer.notice.backToList")}</Link></PageFrame>
  }

  if (item.isError) {
    const missing = isApiError(item.error) && item.error.status === 404
    return (
      <PageFrame width="form">
        <BackLink href="/items">{t("nav.items")}</BackLink>
        {missing ? (
          <p className="text-sm text-muted-foreground">{t("items.detail.notFound")}</p>
        ) : (
          <BlockError message={t("items.detail.loadFailed")} error={item.error} onRetry={() => void item.refetch()} retrying={item.isFetching} />
        )}
      </PageFrame>
    )
  }
  if (item.isLoading || customFields.isLoading || customValues.isLoading || !item.data || !base) {
    return (
      <PageFrame width="form">
        <BlockLoading rows={6} />
      </PageFrame>
    )
  }

  const heading = (
    <>
      <BackLink href={`/items/${id}`}>{base.name}</BackLink>
      <PageHeading title={t("items.edit.title")} />
    </>
  )

  if (readOnly) {
    return (
      <PageFrame width="form">
        {heading}
        <ViewerNotice
          backHref={`/items/${id}`}
          backLabel={t("items.detail.backToItem")}
        />
      </PageFrame>
    )
  }

  // 能不能改由伺服器決定（can_edit）。分享給家庭的物品，編輯者可以改內容；
  // 照片、批次追蹤、自訂欄位與分享設定仍只有擁有者能動（RO-07）
  const isOwner = base.owner_id === owner
  if (!base.can_edit) {
    return (
      <PageFrame width="form">
        {heading}
        <p role="status" data-testid="edit-not-allowed" className="max-w-measure text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {t("items.edit.notEditable", { username: base.owner_username })}
        </p>
      </PageFrame>
    )
  }
  const ownCustomFields = isOwner ? (customFields.data ?? []) : []

  const customValueDefaults = (customValues.data ?? []).reduce<ItemFormValues["custom_values"]>(
    (acc, value) => {
      acc[String(value.custom_field_id)] = value.value as ItemFormValues["custom_values"][string]
      return acc
    },
    {},
  )

  const baseValues = formValuesOf(base, customValueDefaults)
  const defaults: ItemFormValues = editing?.values ?? pending?.values ?? baseValues
  const draftKey = `ims-item-draft:${id}`

  // 批次追蹤的開關跟其他欄位一樣，按「儲存變更」才生效；按取消就什麼都沒變（RO-21）
  const tracking = trackingOverride ?? editing?.trackBatches ?? pending?.trackBatches ?? base.track_batches
  const enableOnSave = tracking && !base.track_batches && !editing && !pending

  /** 失敗時 throw，由表單把伺服器的訊息放回欄位；已填內容留在畫面上。 */
  async function handleSubmit(values: ItemFormValues) {
    // 離線時導頁需要向伺服器抓頁面資料，會失敗；只有確定連得上才導回詳情頁。
    const enqueue = async (reachable: boolean) => {
      if (!owner || !base) throw new Error("missing item or owner")
      try {
        await offlineQueue.save({
          kind: "update", item_id: id, item_name: values.name,
          base_updated_at: editing?.base_updated_at ?? version ?? base.updated_at,
          client_id: editing?.client_id ?? crypto.randomUUID(), owner_user_id: owner,
          created_at: editing?.created_at ?? new Date().toISOString(),
          status: "pending", error_code: null, attempts: 0,
          values, trackBatches: editing?.trackBatches ?? pending?.trackBatches ?? base.track_batches,
          customFields: isOwner ? (customFields.data ?? editing?.customFields ?? []) : [],
        })
      } catch (error) {
        if (error instanceof OfflineStorageError) throw new ItemFormMessageError(t(`offline.${error.code}`))
        throw error
      }
      clearEditingPending()
      toast.success(t("offline.saved"))
      if (reachable) {
        router.push(`/items/${id}`)
        void sync()
      }
    }
    // Resending a failed draft must replace its queued record, retaining its original base.
    if (!navigator.onLine || editing || pending) { await enqueue(navigator.onLine); return }
    if (!base) throw new Error("missing item")
    const body = changedOnly(updateBody(values, base.track_batches), updateBody(baseValues, base.track_batches))
    try {
      if (Object.keys(body).length > 0) {
        const saved = await update.mutateAsync({ body, ifMatch: version ?? base.updated_at })
        setVersion(saved.updated_at)
      }
      setConflict(null)
    } catch (error) {
      const current = conflictItem(error)
      if (current) {
        // 別人先存了：什麼都沒寫入。留著使用者填的內容，列出對方改了什麼，下一次儲存改用新的版本號
        setConflict(current)
        setVersion(current.updated_at)
        throw new ItemFormMessageError(t("items.edit.conflict.notSaved"))
      }
      // 開啟批次追蹤需要連線，排進離線佇列會悄悄少做這一步
      if (!enableOnSave && shouldQueue(error, true)) { await enqueue(false); return }
      throw error
    }
    if (enableOnSave) {
      try {
        // 既有數量併入第一批；數量 0 時不產生批次
        await enableBatches.mutateAsync()
      } catch (error) {
        throw new ItemFormMessageError(describe(error, t("items.form.trackBatchesEnableFailed")))
      }
    }
    if (isOwner) {
      await saveItemCustomValues(id, ownCustomFields, values.custom_values, token)
      await queryClient.invalidateQueries({ queryKey: ["items", id, "custom-values"] })
    }
    toast.success(t("items.toast.updated", { name: values.name }))
    router.push(`/items/${id}`)
  }

  const none = t("items.edit.conflict.empty")
  const conflictFields: Array<[string, (value: ItemRead) => string]> = [
    [t("items.form.name"), (value) => value.name],
    [t("items.form.quantity"), (value) => formatQuantity(value.quantity, value.unit, locale)],
    [t("items.form.location"), (value) => value.location?.path ?? none],
    [t("items.form.category"), (value) => value.category?.name ?? none],
    [t("items.form.barcode"), (value) => value.barcode ?? none],
    [t("items.form.cost"), (value) => value.cost ?? none],
    [t("inventory.settings.min_quantity"), (value) => (value.min_quantity == null ? none : String(value.min_quantity))],
    [t("inventory.settings.target_quantity"), (value) => (value.target_quantity == null ? none : String(value.target_quantity))],
    [t("items.form.description"), (value) => value.description || none],
    [t("items.form.tags"), (value) => value.tags.map((tag) => tag.name).join(t("items.form.listSeparator")) || none],
    [t("items.form.notes"), (value) => value.notes || none],
    [t("items.form.image"), (value) => value.image_id ?? none],
  ]
  const conflictRows = conflict
    ? conflictFields.flatMap(([label, read]) => {
        const before = read(base)
        const after = read(conflict)
        if (before === after) return []
        // 照片只說「換過了」，不把內部 id 秀出來
        return label === t("items.form.image")
          ? [{ label, before: t("items.edit.conflict.imageBefore"), after: t("items.edit.conflict.imageAfter") }]
          : [{ label, before, after }]
      })
    : []

  return (
    <PageFrame width="form">
      {heading}
      {pending && <p role="status" className="text-sm text-muted-foreground">{t("offline.unsyncedChanges")}</p>}
      {conflict ? (
        <section aria-labelledby="edit-conflict-title" data-testid="edit-conflict" className="space-y-2 rounded-md border border-warning/60 p-3 text-sm">
          <h2 id="edit-conflict-title" className="font-semibold">{t("items.edit.conflict.title")}</h2>
          {conflictRows.length > 0 ? (
            <dl className="space-y-1">
              {conflictRows.map((row) => (
                <div key={row.label} className="flex flex-wrap gap-x-2">
                  <dt className="text-muted-foreground">{row.label}</dt>
                  <dd className="min-w-0 wrap-anywhere">
                    {t("items.edit.conflict.change", { before: row.before, after: row.after })}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-muted-foreground">{t("items.edit.conflict.noVisibleChange")}</p>
          )}
          <p className="max-w-measure text-muted-foreground">{t("items.edit.conflict.keepMine")}</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              // 放棄自己的修改，表單換成伺服器目前的內容
              discardItemDraft(draftKey)
              setBase(conflict)
              setVersion(null)
              setTrackingOverride(null)
              setConflict(null)
              setFormKey((key) => key + 1)
            }}
          >
            {t("items.edit.conflict.useTheirs")}
          </Button>
        </section>
      ) : null}
      {isOwner ? null : (
        <p role="status" data-testid="shared-edit-notice" className="max-w-measure text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {t("items.edit.sharedEditor", { username: base.owner_username })}
        </p>
      )}
      <ItemForm
        key={formKey}
        defaultValues={defaults}
        onSubmit={handleSubmit}
        onCancel={() => router.push(`/items/${id}`)}
        submitting={update.isPending}
        submitLabel={t("items.form.saveChanges")}
        draftKey={editing || pending ? undefined : draftKey}
        categories={cats.data ?? []}
        locations={locs.data ?? []}
        tagSuggestions={(tags.data ?? []).map((tag) => tag.name)}
        customFields={ownCustomFields}
        hidden={isOwner ? undefined : [
          "image", "tracking",
          ...(base.hide_cost ? ["cost" as const] : []),
          ...(base.hide_notes ? ["notes" as const] : []),
        ]}
        trackBatches={tracking}
        trackBatchesLocked={base.track_batches}
        disableEnableTracking={!online}
        onTrackBatchesChange={(next) => setTrackingOverride(next)}
      />
    </PageFrame>
  )
}
