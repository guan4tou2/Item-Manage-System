"use client"

import { BackLink } from "@/components/common/back-link"
import { BlockLoading } from "@/components/common/block-state"
import { PageFrame, PageHeading } from "@/components/common/page-frame"
import { useQuery } from "@tanstack/react-query"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { ViewerNotice } from "@/components/common/viewer-notice"
import { BatchEntryCard } from "@/components/ai/batch-entry-card"
import { newItemDraftKey } from "@/components/items/item-draft"
import { ItemForm, ItemFormMessageError, type ItemFormValues } from "@/components/items/item-form"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { listCustomFields, listItemTemplates } from "@/lib/api/customization"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { useCategories } from "@/lib/hooks/use-categories"
import { useCreateItem, useItem } from "@/lib/hooks/use-items"
import { useLocations } from "@/lib/hooks/use-locations"
import { useTags } from "@/lib/hooks/use-tags"
import { useAuthStore } from "@/lib/auth/auth-store"
import { submitItem } from "@/lib/offline/submission"
import { shouldQueue } from "@/lib/offline/queue"
import { OfflineStorageError } from "@/lib/offline/storage"
import { clearEditingPending, getEditingPending, offlineQueue, useOnline } from "@/lib/offline/runtime"

const empty: ItemFormValues = {
  name: "",
  description: "",
  barcode: "",
  cost: "",
  category_id: null,
  location_id: null,
  quantity: 1,
  unit: "",
  expiry_date: "",
  notes: "",
  image_id: null,
  tag_names: [],
  custom_values: {},
}

export default function NewItemPage() {
  const t = useTranslations()
  const router = useRouter()
  const searchParams = useSearchParams()
  const barcodePrefill = searchParams.get("barcode")
  // 「複製成新物品」：帶入分類、位置、單位與庫存設定；條碼、照片與數量是那一件自己的，不帶（RO-15）
  const copyId = searchParams.get("copy") ?? undefined
  const source = useItem(copyId)
  const token = useAccessToken()
  const readOnly = useReadOnly()
  const owner = useAuthStore((s) => s.user?.id)
  const [editing] = useState(() => getEditingPending(owner))
  const [continuous,setContinuous]=useState(false)
  const [defaults,setDefaults]=useState(empty)
  const [clientId,setClientId] = useState(() => editing?.client_id ?? crypto.randomUUID())
  const [trackBatches, setTrackBatches] = useState(editing?.trackBatches ?? false)
  const online = useOnline()
  const create = useCreateItem(clientId)
  useEffect(() => () => clearEditingPending(), [])
  const cats = useCategories()
  const locs = useLocations()
  const tags = useTags()
  const customFields = useQuery({
    queryKey: ["customization", "custom-fields"],
    queryFn: () => listCustomFields(token),
    enabled: token !== null,
  })
  const itemTemplates = useQuery({
    queryKey: ["customization", "item-templates"],
    queryFn: () => listItemTemplates(token),
    enabled: token !== null,
  })

  /** 失敗時 throw，由表單把伺服器的訊息放回欄位；已填內容留在畫面上。 */
  async function handleSubmit(values: ItemFormValues, _event?: unknown, chosenHousehold?: string | null) {
    const draft = {
      values,
      trackBatches: trackBatches || Boolean(values.expiry_date),
      customFields: customFields.data ?? editing?.customFields ?? [],
    }
    const enqueue = async () => {
      if (!owner) throw new Error("missing owner")
      try {
        await offlineQueue.save({
          ...draft, client_id: clientId, owner_user_id: owner,
          created_at: editing?.created_at ?? new Date().toISOString(),
          status: "pending", error_code: null, attempts: 0,
        })
      } catch (error) {
        if (error instanceof OfflineStorageError) throw new ItemFormMessageError(t(`offline.${error.code}`))
        throw error
      }
      clearEditingPending()
      toast.success(t("offline.saved"))
      router.push("/items")
    }
    if (!navigator.onLine) {
      await enqueue()
      return
    }
    let outcome
    try {
      outcome = await submitItem(draft, clientId, token, (body) => create.mutateAsync(body))
    } catch (error) {
      if (shouldQueue(error, true)) {
        await enqueue()
        return
      }
      throw error
    }
    if (editing) await offlineQueue.remove(editing.client_id)
    clearEditingPending()
    if (outcome.partial === "custom") {
      // 物品已建立、自訂欄位沒存好：留在表單上，再送一次會沿用同一個 Idempotency-Key，不會重複建立
      throw new ItemFormMessageError(t("items.form.customValuesFailed"))
    }
    // 固定 id：連續新增時只留最新一則，不會疊起來蓋住送出列
    toast.success(t("items.toast.created", { name: values.name }), { id: "item-created" })
    if (continuous && !editing) {
      // 自己選過「只有你」或某個家庭時，下一件沿用；沒選過就讓它繼續跟著位置
      setDefaults({ ...empty, category_id: values.category_id, location_id: values.location_id, household_id: chosenHousehold })
      setTrackBatches(false)
      setClientId(crypto.randomUUID())
      window.scrollTo(0, 0)
      return
    }
    router.push(`/items/${outcome.item.id}`)
  }

  if (readOnly) {
    return (
      <PageFrame width="form">
        <BackLink href="/items">{t("nav.items")}</BackLink>
        <PageHeading title={t("items.list.new")} />
        <ViewerNotice backHref="/items" backLabel={t("viewer.notice.backToList")} />
      </PageFrame>
    )
  }

  return (
    <PageFrame width="form">
      <BackLink href="/items">{t("nav.items")}</BackLink>
      <PageHeading title={t("items.list.new")}>
        {online ? <BatchEntryCard /> : null}
      </PageHeading>
      {copyId && source.isLoading ? <BlockLoading rows={6} /> : (
      <ItemForm
        key={clientId}
        defaultValues={editing?.values ?? (source.data && defaults === empty ? {
          ...empty,
          name: source.data.name,
          description: source.data.description ?? "",
          cost: source.data.cost ?? "",
          category_id: source.data.category?.id ?? null,
          location_id: source.data.location?.id ?? null,
          unit: source.data.unit,
          pack_size: source.data.pack_size,
          min_quantity: source.data.min_quantity,
          target_quantity: source.data.target_quantity,
          notes: source.data.notes ?? "",
          tag_names: source.data.tags.map((tag) => tag.name),
        } : defaults)}
        onSubmit={handleSubmit}
        onCancel={() => router.push("/items")}
        submitting={create.isPending}
        submitLabel={t("items.form.saveItem")}
        draftKey={editing || !owner ? undefined : newItemDraftKey(owner)}
        allowExpiryDate
        checkSameName
        autoFocusName={!barcodePrefill}
        categories={cats.data ?? []}
        locations={locs.data ?? []}
        tagSuggestions={(tags.data ?? []).map((tag) => tag.name)}
        customFields={customFields.data ?? editing?.customFields ?? []}
        itemTemplates={itemTemplates.data ?? []}
        trackBatches={trackBatches}
        disableEnableTracking={false}
        onTrackBatchesChange={setTrackBatches}
        barcodePrefill={barcodePrefill}
        showSharing
        footer={!editing && !barcodePrefill ? (
          <div className="flex min-h-11 items-center gap-3">
            <Checkbox
              id="continuous-add"
              checked={continuous}
              onCheckedChange={(checked) => setContinuous(checked === true)}
            />
            <Label htmlFor="continuous-add" className="font-normal leading-5">{t("living.againCreate")}</Label>
          </div>
        ) : null}
      />
      )}
    </PageFrame>
  )
}
