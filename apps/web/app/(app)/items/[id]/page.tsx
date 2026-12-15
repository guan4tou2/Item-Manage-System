"use client"

import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ListPlus, Copy } from "lucide-react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"

import { EditableOnly } from "@/components/common/editable-only"
import { DeleteItemDialog } from "@/components/items/delete-item-dialog"
import { FavoriteButton } from "@/components/items/favorite-button"
import { ItemCustomValuesDetail } from "@/components/items/item-custom-values-detail"
import { LabelBarcode } from "@/components/items/label-barcode"
import { AuthImage } from "@/components/common/auth-image"
import { LoanCard } from "@/components/collaboration/loan-card"
import { NewTransferDialog } from "@/components/collaboration/new-transfer-dialog"
import { ReadonlyBadge } from "@/components/collaboration/readonly-badge"
import { Badge } from "@/components/ui/badge"
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  createItemTemplate,
  listCustomFields,
  listItemCustomValues,
  type ItemCustomValueRead,
} from "@/lib/api/customization"
import type { ItemRead } from "@/lib/api/items"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { useDeleteItem, useItem } from "@/lib/hooks/use-items"
import { formatCurrency } from "@/lib/format/currency"
import { truncatePath } from "@/lib/locations/tree"
import { usePreferences } from "@/lib/preferences/use-preferences"
import { offlineQueue, usePendingItems } from "@/lib/offline/runtime"
import { shouldQueue } from "@/lib/offline/queue"
import { OfflineStorageError } from "@/lib/offline/storage"
import {ConsolidatePanel} from "@/components/items/consolidate-panel"
import {ItemHandoff} from "@/components/home/handoff"
import { LastVerified } from "@/components/home/inventory-review"
import { AssetPanel } from "@/components/home/asset-panel"
import { InventoryActions } from "@/components/inventory/inventory-actions"
import { InventoryInsights } from "@/components/inventory/inventory-insights"
import { ItemShoppingAction } from "@/components/shopping/add-to-shopping-button"
import { Reminders } from "@/components/home/reminders"
import { useGroups } from "@/lib/hooks/use-groups"
import { ItemHousehold } from "@/components/items/item-household"
import { BatchSection } from "@/components/items/batch-section"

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
  const prefs = usePreferences()
  const currency = prefs.data?.currency ?? "TWD"
  const readOnly = useReadOnly()
  const currentUserId = useAuthStore((s) => s.user?.id ?? "")
  const groups = useGroups()
  const isOwner = item.data?.owner_id === currentUserId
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
    onError: () => toast.error(t("items.detail.templateSaveFailed")),
  })

  async function handleDelete() {
    try {
      // 離線時留在本頁顯示「已排入刪除」；導回清單需要連線。
      const enqueue = async (reachable: boolean) => {
        if (!item.data || !currentUserId) throw new Error("missing item or owner")
        const i = item.data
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
      toast.success(t("items.toast.deleted"))
      router.push("/items")
    } catch (error) {
      toast.error(t(error instanceof OfflineStorageError ? `offline.${error.code}` : "items.toast.saveFailed"))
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
    return <PageFrame><p role="status" className="text-sm text-muted-foreground">{t("offline.pendingDeletion")}</p><Link href="/items" className="inline-flex min-h-11 items-center text-primary underline">{t("viewer.notice.backToList")}</Link></PageFrame>
  }

  if (item.isLoading) {
    return (
      <PageFrame>
        <Skeleton className="h-64 w-full max-w-2xl" />
      </PageFrame>
    )
  }
  if (item.isError || !item.data) {
    return (
      <PageFrame>
        <p className="text-muted-foreground">{t("items.detail.notFound")}</p>
      </PageFrame>
    )
  }

  const i = item.data
  const canAdjust = !readOnly && !pending && (isOwner || !!groups.data?.some(group =>
    group.id === i.household_id && group.my_role !== "viewer"
  ))
  return (
    <PageFrame>
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem><BreadcrumbLink href="/items">{t("nav.items")}</BreadcrumbLink></BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem><BreadcrumbPage className="line-clamp-1 max-w-[60vw] break-all">{i.name}</BreadcrumbPage></BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* min-w-0＋overflow-wrap:anywhere：沒有斷字機會的長名稱（條碼、代號）在手機寬度也要能折行，不可撐出水平捲軸 */}
        <div className="flex min-w-0 items-center gap-2">
          <PageTitle className="min-w-0 [overflow-wrap:anywhere]">{i.name}</PageTitle>
          {isOwner && pending?.kind !== "delete" ? (
            <EditableOnly>
              <FavoriteButton itemId={i.id} isFavorite={i.is_favorite} />
            </EditableOnly>
          ) : null}
        </div>
        {pending?.kind !== "delete" && <div className="flex flex-wrap gap-2">
          {isOwner ? (
            <>
              <EditableOnly>
                <Button asChild variant="outline">
                  <Link href={`/items/${i.id}/edit`}>{t("items.detail.edit")}</Link>
                </Button>
              </EditableOnly>

            </>
          ) : (
            canAdjust ? <Badge variant="secondary" className="whitespace-normal [overflow-wrap:anywhere]">{t("home.sharedBy", {username:i.owner_username})}</Badge> : <ReadonlyBadge ownerUsername={i.owner_username} />
          )}
        </div>}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 [overflow-wrap:anywhere]">
        <span className="font-medium tabular-nums">{t("items.form.quantity")} · {i.quantity} {i.unit}</span>
        <span className="text-sm text-muted-foreground">{i.location?.path || t("home.noLocation")}</span>
        {isOwner && <Badge variant="outline">{t(i.household_id ? "household.family" : "household.private")}</Badge>}
      </div>

      {pending?.kind === "update" && <p role="status" className="text-sm text-muted-foreground">{t("offline.unsyncedChanges")}</p>}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <InventoryActions key={i.id} item={i} disabled={!canAdjust} />
          {canAdjust && <ItemShoppingAction itemId={i.id} />}
        </div>
        <Reminders key={i.id} itemId={i.id} editable={canAdjust} />
      </div>

      {i.image_id ? (
        <AuthImage
          imageId={i.image_id}
          alt={i.name}
          className="max-h-64 max-w-full rounded-sm border object-contain"
        />
      ) : null}

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 max-w-2xl">
        <div>
          <dt className="text-sm text-muted-foreground">{t("items.form.description")}</dt>
          <dd>{i.description || "—"}</dd>
        </div>
        {i.barcode ? (
          <div>
            <dt className="text-sm text-muted-foreground">{t("items.form.barcode")}</dt>
            <dd className="flex items-center gap-1">
              <span className="font-mono">{i.barcode}</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                aria-label={t("items.detail.copyBarcode")}
                onClick={() => void copyBarcode(i.barcode as string)}
              >
                <Copy className="h-4 w-4" />
              </Button>
            </dd>
            {/* Phase 37：條碼圖（Code128）；不可編碼時只留下方文字 */}
            <LabelBarcode value={i.barcode} />
          </div>
        ) : null}
        <div>
          <dt className="text-sm text-muted-foreground">{t("items.form.cost")}</dt>
          <dd className="tabular-nums" data-testid="item-cost">
            {prefs.isPending ? (
              <Skeleton className="h-4 w-20" />
            ) : (
              formatCurrency(i.cost, currency, locale)
            )}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{t("items.form.category")}</dt>
          <dd>{i.category?.name ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{t("items.form.location")}</dt>
          <dd>
            {i.location ? (
              <span
                className="font-mono text-sm"
                title={i.location.path}
                data-testid="item-location-path"
              >
                {truncatePath(i.location.path)}
              </span>
            ) : (
              "—"
            )}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-sm text-muted-foreground">{t("items.form.tags")}</dt>
          <dd className="space-x-1">
            {i.tags.length === 0 ? "—" : i.tags.map((tag) => <Badge key={tag.id} variant="secondary">{tag.name}</Badge>)}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-sm text-muted-foreground">{t("items.form.notes")}</dt>
          <dd className="whitespace-pre-wrap">{i.notes || "—"}</dd>
        </div>
      </dl>

      {canAdjust && <ConsolidatePanel id={i.id}/>}
      {!pending && <ItemHandoff id={i.id}/>}
      {isOwner && !pending && <LastVerified id={i.id} />}
      {isOwner && !readOnly && !pending && <AssetPanel id={i.id} />}
      <InventoryInsights itemId={i.id} />
      <ItemHousehold
        itemId={i.id}
        householdId={i.household_id ?? null}
        editable={isOwner && !readOnly && !pending}
      />

      {i.track_batches ? <BatchSection itemId={i.id} canEdit={isOwner && !readOnly && pending?.kind !== "delete"} defaultCost={i.cost} currency={currency} /> : null}

      {isOwner ? (
        <ItemCustomValuesDetail
          customFields={customFields.data ?? []}
          values={displayedCustomValues}
          loading={customFields.isLoading || customValues.isLoading}
        />
      ) : null}

      {isOwner && !readOnly && pending?.kind !== "delete" ? (
        <div className="max-w-2xl">
          <LoanCard itemId={i.id} quantity={i.quantity} />
        </div>
      ) : null}

      {isOwner && pending?.kind !== "delete" && (
        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
              {/* 列印標籤為讀取性操作，viewer 維持可用（登錄決策） */}
              <Button asChild variant="outline">
                <Link href={`/items/${i.id}/label` as never}>{t("items.detail.printLabel")}</Link>
              </Button>
              <EditableOnly>
                <>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => saveTemplate.mutate()}
                    disabled={saveTemplate.isPending || customValues.isLoading}
                  >
                    <ListPlus className="mr-2 h-4 w-4" aria-hidden="true" />
                    {saveTemplate.isPending
                      ? t("items.detail.savingTemplate")
                      : t("items.detail.saveAsTemplate")}
                  </Button>
                  <NewTransferDialog itemId={i.id} />
                  <DeleteItemDialog onConfirm={handleDelete} pending={del.isPending} />
                </>
              </EditableOnly>
        </div>
      )}

      {readOnly ? (
        <p
          role="status"
          data-testid="viewer-item-notice"
          className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-3 max-w-2xl rounded-md border bg-background/95 px-4 py-3 text-sm text-muted-foreground shadow-xs backdrop-blur-sm supports-[backdrop-filter]:bg-background/85"
        >
          {t("viewer.itemNotice")}
        </p>
      ) : null}
    </PageFrame>
  )
}
