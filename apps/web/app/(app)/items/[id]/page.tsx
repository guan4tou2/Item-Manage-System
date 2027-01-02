"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronDown, Copy } from "lucide-react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { toast } from "sonner"

import { LoanCard } from "@/components/collaboration/loan-card"
import { NewTransferDialog } from "@/components/collaboration/new-transfer-dialog"
import { ReadonlyBadge } from "@/components/collaboration/readonly-badge"
import { AuthImage } from "@/components/common/auth-image"
import { BackLink } from "@/components/common/back-link"
import { BlockError, BlockLoading } from "@/components/common/block-state"
import { EditableOnly } from "@/components/common/editable-only"
import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { showUndoToast } from "@/components/common/undo-toast"
import { AssetPanel } from "@/components/home/asset-panel"
import { ItemHandoff } from "@/components/home/handoff"
import { LastVerified } from "@/components/home/inventory-review"
import { Reminders } from "@/components/home/reminders"
import { DailyUse } from "@/components/inventory/daily-use"
import { InventoryActions } from "@/components/inventory/inventory-actions"
import { InventoryInsights } from "@/components/inventory/inventory-insights"
import { BatchSection } from "@/components/items/batch-section"
import { ConsolidatePanel } from "@/components/items/consolidate-panel"
import { QuantityHistory } from "@/components/items/quantity-history"
import { ExpiryBadge } from "@/components/items/expiry-badge"
import { FavoriteButton } from "@/components/items/favorite-button"
import { ItemCustomValuesDetail } from "@/components/items/item-custom-values-detail"
import { ItemHousehold } from "@/components/items/item-household"
import { LabelBarcode } from "@/components/items/label-barcode"
import { ItemShoppingAction } from "@/components/shopping/add-to-shopping-button"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { isApiError } from "@/lib/api/client"
import {
  createItemTemplate,
  listCustomFields,
  listItemCustomValues,
  type ItemCustomValueRead,
} from "@/lib/api/customization"
import { restoreItem, type ItemRead } from "@/lib/api/items"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { formatCurrency } from "@/lib/format/currency"
import { formatDate } from "@/lib/format/date"
import { useBatches } from "@/lib/hooks/use-batches"
import { useDeleteItem, useItem } from "@/lib/hooks/use-items"
import { truncatePath } from "@/lib/locations/tree"
import { shouldQueue } from "@/lib/offline/queue"
import { offlineQueue, usePendingItems } from "@/lib/offline/runtime"
import { OfflineStorageError } from "@/lib/offline/storage"
import { usePreferences } from "@/lib/preferences/use-preferences"

function templatePayloadFromItem(item: ItemRead, customValues: ItemCustomValueRead[]) {
  const payload: Record<string, unknown> = {
    name: item.name,
    quantity: item.quantity,
  }
  if (item.description?.trim()) payload.description = item.description
  if (item.notes?.trim()) payload.notes = item.notes

  const tagNames = item.tags.map((tag) => tag.name).filter(Boolean)
  if (tagNames.length > 0) payload.tag_names = tagNames

  const customValueMap: Record<string, unknown> = {}
  for (const customValue of customValues) {
    if (customValue.value !== undefined && customValue.value !== null && customValue.value !== "") {
      customValueMap[String(customValue.custom_field_id)] = customValue.value
    }
  }
  if (Object.keys(customValueMap).length > 0) payload.custom_values = customValueMap

  return payload
}

/**
 * 次要功能的收合列：預設收合，第一次展開才掛載內容（也才發出它的查詢）。
 * `anchor`：網址帶 `#anchor` 進來時自動展開（重複物品清單會連到 `#item-consolidation`）。
 */
function Disclosure({ title, anchor, children }: { title: string; anchor?: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null)
  const [opened, setOpened] = useState(false)
  useEffect(() => {
    if (!anchor || window.location.hash !== `#${anchor}` || !ref.current) return
    ref.current.open = true
    ref.current.scrollIntoView({ block: "start" })
  }, [anchor])
  return (
    <details
      ref={ref}
      id={anchor}
      className="group border-t"
      onToggle={(event) => { if (event.currentTarget.open) setOpened(true) }}
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">{title}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" />
      </summary>
      <div className="pb-5 pt-1">{opened ? children : null}</div>
    </details>
  )
}

/** 借出過了預計歸還日還沒還：在名稱旁標出來，用語跟首頁、通知一致（RO-13）。 */
/** 借出狀態直接用物品上的欄位（RO-13）：家人也看得到，不必另外讀借用紀錄。 */
function LoanMark({ item }: { item: ItemRead }) {
  const t = useTranslations()
  const locale = useLocale()
  if (item.loan_overdue) {
    return <span data-testid="loan-overdue" className="font-medium text-destructive">{t("items.detail.loanOverdue")}</span>
  }
  if (item.loans_active < 1) return null
  return (
    <span data-testid="loan-active">
      {item.loan_due
        ? t("items.detail.onLoanDue", { date: formatDate(item.loan_due, locale) })
        : t("items.detail.onLoan")}
    </span>
  )
}

export default function ItemDetailPage() {
  const t = useTranslations()
  const router = useRouter()
  const queryClient = useQueryClient()
  const params = useParams<{ id: string }>()
  const id = params?.id ?? ""
  const pending = usePendingItems().find((row) => row.item_id === id)
  const item = useItem(id)
  const del = useDeleteItem()
  const token = useAccessToken()
  const locale = useLocale()
  const describe = useApiErrorMessage()
  const prefs = usePreferences()
  const currency = prefs.data?.currency ?? "TWD"
  const readOnly = useReadOnly()
  const currentUserId = useAuthStore((s) => s.user?.id ?? "")
  const isOwner = item.data?.owner_id === currentUserId
  // 與批次區塊共用同一份查詢：最早到期的那一批顯示在名稱旁
  const batches = useBatches(item.data?.track_batches ? id : undefined)
  const soonestExpiry = (batches.data ?? [])
    .filter((batch) => batch.quantity > 0 && !batch.is_depleted && batch.expiry_date)
    .map((batch) => batch.expiry_date as string)
    .sort()[0]
  const customFields = useQuery({
    queryKey: ["customization", "custom-fields"],
    queryFn: () => listCustomFields(token),
    enabled: token !== null && isOwner,
  })
  const customValues = useQuery({
    queryKey: ["items", id, "custom-values"],
    queryFn: () => listItemCustomValues(id, token),
    enabled: token !== null && !!id && isOwner,
  })
  const displayedCustomValues = pending?.kind === "update" && pending.status !== "conflict"
    ? Object.entries(pending.values.custom_values).map(([field, value]) => ({ custom_field_id: Number(field), value }))
    : customValues.data ?? []
  const saveTemplate = useMutation({
    mutationFn: () => {
      if (!item.data) throw new Error("missing item")
      return createItemTemplate(
        {
          name: t("items.detail.templateName", { name: item.data.name }),
          payload: templatePayloadFromItem(item.data, displayedCustomValues),
        },
        token,
      )
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["customization", "item-templates"] })
      toast.success(t("items.detail.templateSaved"))
    },
    onError: (error) => toast.error(describe(error, t("items.detail.templateSaveFailed"))),
  })

  /**
   * 移到垃圾桶可以復原，所以不跳確認框：直接刪除、回清單，toast 上提供「復原」（DESIGN §7.4）。
   * 離線時排入待同步，可在清單的「待同步」捨棄。
   */
  async function handleDelete() {
    if (!item.data) return
    const i = item.data
    try {
      // 離線時留在本頁顯示「已排入刪除」；導回清單需要連線。
      const enqueue = async (reachable: boolean) => {
        if (!currentUserId) throw new Error("missing owner")
        await offlineQueue.save({
          kind: "delete", item_id: id, item_name: i.name, base_updated_at: i.updated_at,
          client_id: crypto.randomUUID(), owner_user_id: currentUserId, created_at: new Date().toISOString(),
          status: "pending", error_code: null, attempts: 0,
          values: { name: i.name, quantity: i.quantity, category_id: i.category?.id ?? null, location_id: i.location?.id ?? null, tag_names: [], custom_values: {} },
          trackBatches: i.track_batches, customFields: [],
        })
        toast.success(t("offline.saved"))
        if (reachable) router.push("/items")
      }
      if (!navigator.onLine || pending) { await enqueue(navigator.onLine); return }
      try { await del.mutateAsync(id) }
      catch (error) {
        if (shouldQueue(error, true)) { await enqueue(false); return }
        throw error
      }
      router.push("/items")
      showUndoToast(t("items.detail.movedToTrash", { name: i.name }), {
        undoLabel: t("state.undo"),
        onUndo: async () => {
          try {
            await restoreItem(id, token)
            await queryClient.invalidateQueries({ queryKey: ["items"] })
            toast.success(t("items.detail.restored", { name: i.name }))
          } catch (error) {
            toast.error(describe(error, t("items.trash.restoreFailed")))
          }
        },
      })
    } catch (error) {
      toast.error(error instanceof OfflineStorageError ? t(`offline.${error.code}`) : describe(error, t("items.detail.deleteFailed")))
    }
  }

  async function copyBarcode(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      toast.success(t("items.detail.barcodeCopied"))
    } catch {
      toast.error(t("items.detail.barcodeCopyFailed"))
    }
  }

  if (pending?.kind === "delete" && pending.status !== "conflict") {
    return (
      <PageFrame>
        <BackLink href="/items">{t("nav.items")}</BackLink>
        <p role="status" className="max-w-measure text-sm text-muted-foreground">{t("offline.pendingDeletion")}</p>
      </PageFrame>
    )
  }

  if (item.isLoading) {
    return (
      <PageFrame>
        <BlockLoading rows={6} />
      </PageFrame>
    )
  }
  if (item.isError || !item.data) {
    const missing = !item.isError || (isApiError(item.error) && item.error.status === 404)
    return (
      <PageFrame>
        <BackLink href="/items">{t("nav.items")}</BackLink>
        {missing ? (
          // 掃到別人沒分享的標籤也會來到這裡：說明可能的原因，給一條回去的路（RO-28）
          <div className="space-y-3">
            <PageTitle>{t("items.detail.notFound")}</PageTitle>
            <p className="max-w-measure text-sm text-muted-foreground">{t("items.detail.notFoundReason")}</p>
            <Button asChild variant="outline">
              <Link href="/items">{t("items.detail.notFoundBack")}</Link>
            </Button>
          </div>
        ) : (
          <BlockError message={t("items.detail.loadFailed")} error={item.error} onRetry={() => void item.refetch()} retrying={item.isFetching} />
        )}
      </PageFrame>
    )
  }

  const i = item.data
  // 能不能改由伺服器決定（can_edit）：擁有者，或物品所屬家庭的擁有者／管理員／編輯者（RO-07）
  const canEdit = i.can_edit && !readOnly && !pending
  // 分享範圍與隱藏設定只有擁有者能動；移到垃圾桶還包含家庭的擁有者與管理員（can_delete）
  const canManage = isOwner && !readOnly && !pending
  const lowStock = i.min_quantity != null && i.quantity < i.min_quantity
  const tags = i.tags.map((tag) => tag.name).join(t("items.form.listSeparator"))
  const term = "text-sm text-muted-foreground"
  return (
    <PageFrame>
      <BackLink href="/items">{t("nav.items")}</BackLink>

      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        {/* min-w-0＋overflow-wrap:anywhere：沒有斷字機會的長名稱（條碼、代號）在手機寬度也要能折行，不可撐出水平捲軸 */}
        <div className="min-w-0 space-y-1">
          <PageTitle>{i.name}</PageTitle>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {/* 狀態放在名稱旁：過期或快到期不必捲到批次區才看得到 */}
            {soonestExpiry ? <ExpiryBadge date={soonestExpiry} fallback="none" /> : null}
            {lowStock ? <span className="font-medium text-warning">{t("items.list.lowStock")}</span> : null}
            <LoanMark item={i} />
            {i.location ? (
              <span title={i.location.path} data-testid="item-location-path">{truncatePath(i.location.path)}</span>
            ) : (
              <span>{t("home.noLocation")}</span>
            )}
            {i.category ? <span>{i.category.name}</span> : null}
            {isOwner ? <span>{t(i.household_id ? "household.family" : "household.private")}</span> : null}
          </p>
        </div>
        {pending?.kind !== "delete" && (
          <div className="flex flex-wrap items-center gap-2">
            {i.can_edit ? (
              <EditableOnly>
                {isOwner ? <FavoriteButton itemId={i.id} isFavorite={i.is_favorite} /> : null}
                <Button asChild variant="outline">
                  <Link href={`/items/${i.id}/edit`}>{t("items.detail.edit")}</Link>
                </Button>
              </EditableOnly>
            ) : (
              <ReadonlyBadge ownerUsername={i.owner_username} />
            )}
          </div>
        )}
      </div>

      {pending?.kind === "update" && <p role="status" className="text-sm text-muted-foreground">{t("offline.unsyncedChanges")}</p>}
      {readOnly ? (
        <p role="status" data-testid="viewer-item-notice" className="max-w-measure text-sm text-muted-foreground">
          {t("viewer.itemNotice")}
        </p>
      ) : !isOwner && i.can_edit ? (
        // 別人分享的物品：直接說能做什麼、不能做什麼，不留會失敗的按鈕（RO-07）
        <p role="status" data-testid="shared-item-notice" className="max-w-measure text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {t(i.can_delete ? "items.detail.sharedManageable" : "items.detail.sharedEditable", { username: i.owner_username })}
        </p>
      ) : null}

      <div className="grid items-start gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          <div className="space-y-3">
            <p className="text-3xl font-semibold leading-tight tabular-nums" data-testid="item-quantity">
              {i.quantity.toLocaleString(locale)}
              {i.unit ? <span className="ml-2 text-base font-normal text-muted-foreground">{i.unit}</span> : null}
              <span className="sr-only">{t("items.form.quantity")}</span>
            </p>
            <InventoryActions key={i.id} item={i} disabled={!canEdit} />
            {canEdit && <ItemShoppingAction itemId={i.id} />}
            <DailyUse key={`daily-${i.id}`} item={i} editable={canEdit} />
          </div>

          {i.track_batches ? (
            <BatchSection itemId={i.id} itemName={i.name} canEdit={i.can_edit && !readOnly && pending?.kind !== "delete"} defaultCost={i.cost} currency={currency} />
          ) : null}

          {/* 只列出有內容的欄位；空的欄位不佔版面，要補請按「編輯」 */}
          {i.description || i.barcode || i.cost != null || tags || i.notes ? (
            <dl className="grid grid-cols-1 gap-x-6 gap-y-4 border-t pt-4 sm:grid-cols-2">
              {i.description ? (
                <div className="sm:col-span-2">
                  <dt className={term}>{t("items.form.description")}</dt>
                  <dd className="max-w-measure whitespace-pre-wrap [overflow-wrap:anywhere]">{i.description}</dd>
                </div>
              ) : null}
              {i.barcode ? (
                <div>
                  <dt className={term}>{t("items.form.barcode")}</dt>
                  <dd className="flex items-center gap-1">
                    <span className="font-mono [overflow-wrap:anywhere]">{i.barcode}</span>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={t("items.detail.copyBarcode")}
                      onClick={() => void copyBarcode(i.barcode as string)}
                    >
                      <Copy aria-hidden="true" />
                    </Button>
                  </dd>
                  {/* Phase 37：條碼圖（Code128）；不可編碼時只留下方文字 */}
                  <LabelBarcode value={i.barcode} />
                </div>
              ) : null}
              {i.cost != null ? (
                <div>
                  <dt className={term}>{t("items.form.cost")}</dt>
                  <dd className="tabular-nums" data-testid="item-cost">
                    {prefs.isPending ? <Skeleton className="h-4 w-20" /> : formatCurrency(i.cost, currency, locale)}
                  </dd>
                </div>
              ) : null}
              {tags ? (
                <div className="sm:col-span-2">
                  <dt className={term}>{t("items.form.tags")}</dt>
                  <dd className="[overflow-wrap:anywhere]">{tags}</dd>
                </div>
              ) : null}
              {i.notes ? (
                <div className="sm:col-span-2">
                  <dt className={term}>{t("items.form.notes")}</dt>
                  <dd className="max-w-measure whitespace-pre-wrap [overflow-wrap:anywhere]">{i.notes}</dd>
                </div>
              ) : null}
            </dl>
          ) : null}

          {isOwner ? (
            <ItemCustomValuesDetail
              customFields={customFields.data ?? []}
              values={displayedCustomValues}
              loading={customFields.isLoading || customValues.isLoading}
            />
          ) : null}

          {/* 借出與歸還：擁有者與家庭的編輯者都可以；刪除借用紀錄要能刪除物品的人 */}
          {i.can_edit && !readOnly && pending?.kind !== "delete" ? <LoanCard itemId={i.id} quantity={i.quantity} canDeleteRecords={i.can_delete} /> : null}
          {isOwner && !pending && <LastVerified id={i.id} />}
        </div>

        <div className="min-w-0 space-y-6">
          {i.image_id ? (
            <AuthImage
              imageId={i.image_id}
              alt={t("items.detail.photoAlt", { name: i.name })}
              className="max-h-72 max-w-full rounded-sm border object-contain"
            />
          ) : null}
          <Reminders key={i.id} itemId={i.id} editable={canEdit} />
          <ItemHousehold itemId={i.id} householdId={i.household_id ?? null} editable={canManage} />
        </div>
      </div>

      {/* 偶爾才用的功能：預設收合，展開才載入 */}
      <div className="border-b">
        {canEdit ? (
          <Disclosure title={t("consolidate.manage")} anchor="item-consolidation">
            <ConsolidatePanel id={i.id} />
          </Disclosure>
        ) : null}
        {!pending ? (
          <Disclosure title={t("handoff.center")}>
            <ItemHandoff id={i.id} />
          </Disclosure>
        ) : null}
        <Disclosure title={t("inventory.insights.title")}>
          <InventoryInsights itemId={i.id} bare />
        </Disclosure>
        <Disclosure title={t("items.history.title")}>
          <QuantityHistory itemId={i.id} unit={i.unit} />
        </Disclosure>
        {canManage ? <AssetPanel id={i.id} /> : null}
      </div>

      {!isOwner && i.can_delete && !readOnly && pending?.kind !== "delete" ? (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            disabled={del.isPending}
            onClick={() => void handleDelete()}
          >
            {t("items.detail.delete")}
          </Button>
        </div>
      ) : null}
      {isOwner && pending?.kind !== "delete" && (
        <div className="flex flex-wrap items-center gap-2">
          {/* 列印標籤為讀取性操作，viewer 維持可用（登錄決策） */}
          <Button asChild variant="outline">
            <Link href={`/items/${i.id}/label` as never}>{t("items.detail.printLabel")}</Link>
          </Button>
          <EditableOnly>
            <Button
              type="button"
              variant="outline"
              onClick={() => saveTemplate.mutate()}
              disabled={saveTemplate.isPending || customValues.isLoading}
            >
              {t("items.detail.saveAsTemplate")}
            </Button>
            <Button asChild variant="outline">
              <Link href={`/items/new?copy=${i.id}` as never}>{t("items.detail.copy")}</Link>
            </Button>
            <NewTransferDialog itemId={i.id} />
            {/* 與「轉移所有權」拉開距離，避免按錯 */}
            <Button
              type="button"
              variant="ghost"
              className="ml-auto text-destructive hover:text-destructive"
              disabled={del.isPending}
              onClick={() => void handleDelete()}
            >
              {t("items.detail.delete")}
            </Button>
          </EditableOnly>
        </div>
      )}
    </PageFrame>
  )
}
