"use client"

import { BackLink } from "@/components/common/back-link"
import { PageFrame, PageHeading } from "@/components/common/page-frame"
import { useQuery } from "@tanstack/react-query"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { ViewerNotice } from "@/components/common/viewer-notice"
import { BatchEntryCard } from "@/components/ai/batch-entry-card"
import { ItemForm, ItemFormMessageError, type ItemFormValues } from "@/components/items/item-form"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { listCustomFields, listItemTemplates } from "@/lib/api/customization"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { useCategories } from "@/lib/hooks/use-categories"
import { useCreateItem } from "@/lib/hooks/use-items"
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
  async function handleSubmit(values: ItemFormValues) {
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
    if (outcome.partial === "batch") {
      toast.error(t("items.form.trackBatchesEnableFailed"))
      router.push(`/items/${outcome.item.id}`)
      return
    }
    toast.success(t("items.toast.created", { name: values.name }))
    if (continuous && !editing) {
      setDefaults({ ...empty, category_id: values.category_id, location_id: values.location_id })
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
      <ItemForm
        key={clientId}
        defaultValues={editing?.values ?? defaults}
        onSubmit={handleSubmit}
        onCancel={() => router.push("/items")}
        submitting={create.isPending}
        submitLabel={t("items.form.saveItem")}
        draftKey={editing || !owner ? undefined : `ims-item-draft:new:${owner}`}
        allowExpiryDate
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
    </PageFrame>
  )
}
