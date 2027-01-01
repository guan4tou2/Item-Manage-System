"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { CheckCircle2, RotateCcw, Sparkles } from "lucide-react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useEffect, useRef, useState, type BaseSyntheticEvent } from "react"
import { useForm, type Path } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { createBody } from "@/lib/offline/steps"
import { useOnline } from "@/lib/offline/runtime"
import { LocationSelect } from "@/components/locations/location-select"

import { CategorySelect } from "@/components/categories/category-select"
import { BarcodeSourceNote } from "@/components/scan/barcode-source-note"
import { SharePreviewDialog, type SharePreview } from "./share-preview-dialog"
import { NewItemSharing } from "./new-item-sharing"
import { ImageUpload } from "./image-upload"
import { TagMultiSelect } from "./tag-multi-select"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { suggestFromImage } from "@/lib/api/ai"
import { getApiErrorDetail } from "@/lib/api/client"
import type { CategoryTreeNode } from "@/lib/api/categories"
import type { CustomFieldRead, ItemTemplateRead } from "@/lib/api/customization"
import type { LocationRead } from "@/lib/api/locations"
import { useAccessToken } from "@/lib/auth/use-auth"
import { CURRENCY_SYMBOLS, type Currency } from "@/lib/format/currency"
import { useBarcodeLookup } from "@/lib/hooks/use-barcode-lookup"
import { COST_PATTERN, itemCostPayload } from "@/lib/items/cost"
import { usePreferences } from "@/lib/preferences/use-preferences"
import { canonicalizeBarcode, isBarcodeLike } from "@/lib/scan/barcode"
import { suggestionFromLookup, type BarcodeSuggestion } from "@/lib/scan/barcode-suggestion"

const customValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()])

const optionalStockQuantity = z.preprocess(
  (value) => value === "" ? null : typeof value === "string" ? Number(value) : value,
  z.number().int().min(0).max(2147483647).nullish(),
)

export const itemFormSchema = z.object({
  name: z.string().min(1, "nameRequired").max(200, "nameMax"),
  description: z.string().optional(),
  barcode: z.string().max(32, "barcodeMax").optional(),
  cost: z
    .string()
    .trim()
    .regex(COST_PATTERN, "costInvalid")
    .optional(),
  category_id: z.number().nullable(),
  location_id: z.number().nullable(),
  quantity: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.coerce
      .number({ error: "quantityRequired" })
      .int("quantityInteger")
      .min(0, "quantityMin"),
  ),
  unit: z.string().trim().max(32).optional(),
  pack_size: z.preprocess(
    (value) => value === "" ? 1 : typeof value === "string" ? Number(value) : value,
    z.number().int().min(1).max(2147483647).optional(),
  ),
  min_quantity: optionalStockQuantity,
  target_quantity: optionalStockQuantity,
  notes: z.string().optional(),
  household_id: z.string().nullable().optional(),
  hide_cost: z.boolean().optional(),
  hide_notes: z.boolean().optional(),
  image_id: z.string().nullable().optional(),
  tag_names: z.array(z.string()),
  custom_values: z.record(z.string(), customValueSchema).default({}),
})
// zod 4：表單內部狀態是 schema 的輸入型別（quantity 經 preprocess／coerce 前為 unknown），
// 送出時才是解析後的輸出型別。
type ItemFormInput = z.input<typeof itemFormSchema>
export type ItemFormValues = z.infer<typeof itemFormSchema>

interface Props {
  defaultValues: ItemFormValues
  onSubmit: (values: ItemFormValues, event?: BaseSyntheticEvent) => void | Promise<void>
  onCancel: () => void
  submitting: boolean
  categories: CategoryTreeNode[]
  locations: LocationRead[]
  tagSuggestions: string[]
  customFields?: CustomFieldRead[]
  itemTemplates?: ItemTemplateRead[]
  trackBatches?: boolean
  disableEnableTracking?: boolean
  trackBatchesLocked?: boolean
  onTrackBatchesChange?: (value: boolean) => void
  /** 由 /scan 流程帶入的條碼（`?barcode=`）：自動查詢並只填空白欄位。 */
  barcodePrefill?: string | null
  showSharing?: boolean
}

interface AppliedField {
  path: Path<ItemFormValues>
  label: string
  before: unknown
  applied: unknown
  restoreEmptyString?: boolean
}

interface AppliedTemplateState {
  id: number
  name: string
  fields: AppliedField[]
}

function valuesEqual(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function ItemForm({
  defaultValues, onSubmit, onCancel, submitting,
  categories, locations, tagSuggestions, customFields = [], itemTemplates = [],
  trackBatches = false, trackBatchesLocked = false, disableEnableTracking = false, onTrackBatchesChange,
  barcodePrefill = null, showSharing = false,
}: Props) {
  const t = useTranslations()
  const online = useOnline()
  const token = useAccessToken()
  const prefs = usePreferences()
  const currency = prefs.data?.currency ?? "TWD"
  const currencySymbol = CURRENCY_SYMBOLS[currency as Currency] ?? currency
  const [aiBusy, setAiBusy] = useState(false)
  const [draftToShare, setDraftToShare] = useState<(ItemFormValues & { household_id: string }) | null>(null)
  const [appliedTemplate, setAppliedTemplate] = useState<AppliedTemplateState | null>(null)
  const templateButtonRefs = useRef(new Map<number, HTMLButtonElement | null>())
  const form = useForm<ItemFormInput, unknown, ItemFormValues>({
    resolver: zodResolver(itemFormSchema),
    defaultValues: {
      unit: "", pack_size: 1, min_quantity: undefined, target_quantity: undefined,
      ...defaultValues,
    },
  })

  const [lookupCode, setLookupCode] = useState<string | null>(null)
  const [prefill, setPrefill] = useState<BarcodeSuggestion | null>(null)
  const prefillSource = prefill?.source ?? null
  const [localMatches, setLocalMatches] = useState<{
    count: number
    code: string
  } | null>(null)
  const lookup = useBarcodeLookup(lookupCode)
  const prefillApplied = useRef(false)

  // `?barcode=` 帶入：填欄位並查詢（server 快取命中即時）
  useEffect(() => {
    if (prefillApplied.current) return
    if (!barcodePrefill) return
    const canonical = canonicalizeBarcode(barcodePrefill)
    if (!canonical) return
    prefillApplied.current = true
    if (!form.getValues("barcode")) {
      form.setValue("barcode", canonical, { shouldDirty: true })
    }
    setLookupCode(canonical)
  }, [barcodePrefill, form])

  // 建議值（家中紀錄／外查）只填空白欄位（不覆蓋已輸入）；內查命中則提示既有物品
  useEffect(() => {
    const data = lookup.data
    if (!data) return
    if (data.local_matches.length > 0) {
      setLocalMatches({ count: data.local_matches.length, code: data.code })
      return
    }
    setLocalMatches(null)
    const suggestion = suggestionFromLookup(data)
    if (!suggestion) {
      setPrefill(null)
      return
    }
    if (!form.getValues("name")) {
      form.setValue("name", suggestion.name, { shouldDirty: true })
    }
    if (!form.getValues("description") && suggestion.description) {
      form.setValue("description", suggestion.description, { shouldDirty: true })
    }
    if (!form.getValues("unit") && suggestion.unit) {
      form.setValue("unit", suggestion.unit, { shouldDirty: true })
    }
    if (suggestion.packSize && Number(form.getValues("pack_size") ?? 1) === 1) {
      form.setValue("pack_size", suggestion.packSize, { shouldDirty: true })
    }
    if (form.getValues("category_id") === null && suggestion.categoryId != null) {
      form.setValue("category_id", suggestion.categoryId, { shouldDirty: true })
    }
    setPrefill(suggestion)
  }, [lookup.data, form])

  const runBarcodeLookup = () => {
    const canonical = canonicalizeBarcode(form.getValues("barcode") ?? "")
    if (!isBarcodeLike(canonical)) {
      toast.error(t("items.form.barcodeInvalid"))
      return
    }
    form.setValue("barcode", canonical, { shouldDirty: true })
    setPrefill(null)
    setLocalMatches(null)
    setLookupCode(canonical)
  }

  const runAiSuggest = async () => {
    const imageId = form.getValues("image_id")
    if (!imageId) {
      toast.error(t("items.form.uploadImageFirst"))
      return
    }
    setAiBusy(true)
    try {
      const result = await suggestFromImage(imageId, token)
      form.setValue("name", result.name)
      if (result.description) form.setValue("description", result.description)
      const existing = form.getValues("tag_names") ?? []
      const merged = Array.from(new Set([...existing, ...result.tag_suggestions]))
      form.setValue("tag_names", merged)
      toast.success(t("items.form.aiSuggested"))
    } catch (e: unknown) {
      toast.error(getApiErrorDetail(e) ?? t("items.form.aiFailed"))
    } finally {
      setAiBusy(false)
    }
  }

  const applyTemplate = (template: ItemTemplateRead) => {
    const payload = template.payload
    const appliedFields: AppliedField[] = []
    const applyField = (
      path: Path<ItemFormValues>,
      value: unknown,
      label: string,
      options: { restoreEmptyString?: boolean } = {},
    ) => {
      appliedFields.push({
        path,
        label,
        before: form.getValues(path),
        applied: value,
        restoreEmptyString: options.restoreEmptyString,
      })
      form.setValue(path, value as never, { shouldDirty: true, shouldTouch: true })
    }

    if (typeof payload.name === "string") {
      applyField("name", payload.name, t("items.form.name"))
    }
    if (typeof payload.description === "string") {
      applyField("description", payload.description, t("items.form.description"))
    }
    if (typeof payload.quantity === "number") {
      applyField("quantity", payload.quantity, t("items.form.quantity"))
    } else if (typeof payload.quantity === "string" && payload.quantity.trim() !== "") {
      const quantity = Number(payload.quantity)
      if (Number.isFinite(quantity)) {
        applyField("quantity", quantity, t("items.form.quantity"))
      }
    }
    if (typeof payload.notes === "string") {
      applyField("notes", payload.notes, t("items.form.notes"))
    }
    if (Array.isArray(payload.tag_names)) {
      applyField(
        "tag_names",
        payload.tag_names.filter((tag): tag is string => typeof tag === "string"),
        t("items.form.tags"),
      )
    }
    if (payload.custom_values && typeof payload.custom_values === "object" && !Array.isArray(payload.custom_values)) {
      for (const [fieldId, value] of Object.entries(payload.custom_values)) {
        if (
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean" ||
          value === null
        ) {
          const customField = customFields.find((field) => String(field.id) === fieldId)
          applyField(
            `custom_values.${fieldId}` as Path<ItemFormValues>,
            value,
            customField?.name ?? t("items.form.customFields"),
            { restoreEmptyString: customField?.field_type !== "bool" },
          )
        }
      }
    }
    setAppliedTemplate({ id: template.id, name: template.name, fields: appliedFields })
  }

  const clearAppliedTemplate = () => {
    if (!appliedTemplate) return
    const templateId = appliedTemplate.id
    for (const field of appliedTemplate.fields) {
      if (valuesEqual(form.getValues(field.path), field.applied)) {
        const value =
          field.restoreEmptyString && (field.before === null || field.before === undefined)
            ? ""
            : field.before
        form.setValue(field.path, value as never, { shouldDirty: true, shouldTouch: true })
      }
    }
    setAppliedTemplate(null)
    window.setTimeout(() => {
      templateButtonRefs.current.get(templateId)?.focus()
    }, 0)
  }

  const viewAsHousehold = (values: ItemFormValues & { household_id: string }): SharePreview => {
    const queue = [...categories]
    let category = null
    while (queue.length) {
      const node = queue.shift()
      if (!node) break
      if (node.id === values.category_id) {
        category = node.name
        break
      }
      queue.push(...(node.children ?? []))
    }
    return {
      household_name: "",
      items: [{
        id: null, updated_at: null, owner_username: "", name: values.name,
        description: values.description || null, barcode: canonicalizeBarcode(values.barcode ?? "") || null,
        quantity: values.quantity, unit: values.unit ?? "", category,
        location: locations.find((entry) => entry.id === values.location_id)?.path ?? null,
        tags: Array.from(new Set(values.tag_names.map((name) => name.trim().toLowerCase()).filter(Boolean))),
        image_id: values.image_id ?? null,
        cost: values.hide_cost ? null : itemCostPayload(values.cost),
        notes: values.hide_notes ? null : values.notes || null,
        hide_cost: values.hide_cost ?? false, hide_notes: values.hide_notes ?? false,
      }],
    }
  }

  return (
    <form
      onSubmit={form.handleSubmit((values, event) => {
        if (showSharing && values.household_id) {
          setDraftToShare({ ...values, household_id: values.household_id })
          return
        }
        return onSubmit(showSharing ? { ...values, household_id: null } : values, event)
      })}
      className="w-full min-w-0 space-y-5 rounded-lg border bg-card p-4 sm:p-6"
      aria-label="item-form"
    >
      {itemTemplates.length > 0 ? (
        <section className="space-y-2 rounded-md border bg-muted/30 p-3">
          <div className="flex items-center justify-between gap-3">
            <Label className="text-sm font-semibold">{t("items.form.templates")}</Label>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={clearAppliedTemplate}
              disabled={!appliedTemplate}
            >
              <RotateCcw className="h-4 w-4" />
              {t("items.form.clearTemplateValues")}
            </Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {itemTemplates.map((template) => (
              <Button
                key={template.id}
                ref={(node) => {
                  templateButtonRefs.current.set(template.id, node)
                }}
                type="button"
                size="sm"
                variant={appliedTemplate?.id === template.id ? "secondary" : "outline"}
                aria-pressed={appliedTemplate?.id === template.id}
                className="min-w-0 justify-start"
                onClick={() => applyTemplate(template)}
              >
                <span className="truncate">{template.name}</span>
              </Button>
            ))}
          </div>
          {appliedTemplate ? (
            <div role="status" className="rounded-md border bg-background px-3 py-2 text-sm">
              <p className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 text-primary" />
                {t("items.form.templateApplied", { name: appliedTemplate.name })}
              </p>
              <p className="mt-1 text-muted-foreground">
                {t("items.form.templateAppliedFields", {
                  count: appliedTemplate.fields.length,
                  fields: appliedTemplate.fields.map((field) => field.label).join(", "),
                })}
              </p>
            </div>
          ) : null}
        </section>
      ) : null}

      <div>
        <Label htmlFor="name">{t("items.form.name")}</Label>
        <Input id="name" {...form.register("name")} />
        {form.formState.errors.name && (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {t(`items.form.validation.${form.formState.errors.name.message}`)}
          </p>
        )}
      </div>

      <div>
        <Label htmlFor="description">{t("items.form.description")}</Label>
        <Textarea id="description" rows={3} {...form.register("description")} />
      </div>

      <div>
        <Label htmlFor="barcode">{t("items.form.barcode")}</Label>
        <div className="flex gap-2">
          <Input
            id="barcode"
            inputMode="numeric"
            className="flex-1 font-mono"
            {...form.register("barcode")}
          />
          <Button
            type="button"
            variant="outline"
            onClick={runBarcodeLookup}
            disabled={lookup.isFetching}
            aria-label={t("items.form.barcodeLookupAria")}
          >
            {lookup.isFetching
              ? t("items.form.barcodeLookingUp")
              : t("items.form.barcodeLookup")}
          </Button>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("items.form.barcodeHint")}
        </p>
        {form.formState.errors.barcode && (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {t(`items.form.validation.${form.formState.errors.barcode.message}`)}
          </p>
        )}
        {prefillSource ? (
          <p
            data-testid="barcode-prefill-source"
            role="status"
            className="mt-1 text-xs text-muted-foreground"
          >
            {prefillSource === "history"
              ? t("barcodeLookup.form.prefilledHistory")
              : t("items.form.barcodePrefilled", {
                  source:
                    prefillSource === "openfoodfacts"
                      ? t("scan.external.sourceNames.openfoodfacts")
                      : prefillSource === "openlibrary"
                        ? t("scan.external.sourceNames.openlibrary")
                        : prefillSource,
                })}
          </p>
        ) : null}
        {prefill && prefill.source !== "history" ? (
          <div className="mt-1">
            <BarcodeSourceNote
              source={prefill.source}
              sourceUrl={prefill.sourceUrl}
              showLabel={false}
            />
          </div>
        ) : null}
        {prefill?.mergedInto ? (
          <p data-testid="barcode-merged-notice" role="status" className="mt-1 text-xs text-muted-foreground">
            {t("barcodeLookup.history.mergedIntro", { name: prefill.mergedInto.name })}{" "}
            <Link href={`/items/${prefill.mergedInto.id}` as never} className="underline">
              {t("barcodeLookup.history.openMerged", { name: prefill.mergedInto.name })}
            </Link>
          </p>
        ) : null}
      </div>

      {localMatches ? (
        <div
          data-testid="barcode-local-notice"
          role="status"
          className="rounded-md border bg-muted/30 px-3 py-2 text-sm"
        >
          {t("items.form.barcodeLocalMatch", { count: localMatches.count })}{" "}
          <Link
            href={`/items?q=${encodeURIComponent(localMatches.code)}` as never}
            className="underline"
          >
            {t("items.form.barcodeLocalMatchLink")}
          </Link>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label>{t("items.form.category")}</Label>
          <CategorySelect
            value={form.watch("category_id")}
            onChange={(id) => form.setValue("category_id", id)}
            categories={categories}
            label={t("items.form.category")}
            testId="item-category-select"
          />
        </div>

        <div>
          <Label>{t("items.form.location")}</Label>
          <LocationSelect
            value={form.watch("location_id") ?? null}
            onChange={(id) =>
              form.setValue("location_id", id, { shouldDirty: true, shouldTouch: true })
            }
            nodes={locations}
            label={t("items.form.location")}
            testId="item-location-select"
          />
        </div>
      </div>

      <div className="rounded-md border p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <Label htmlFor="track-batches">{t("items.form.trackBatches")}</Label>
            <p id="track-batches-hint" className="text-xs text-muted-foreground">
              {t("items.form.trackBatchesHint")}
            </p>
          </div>
          <Switch
            id="track-batches"
            checked={trackBatches}
            onCheckedChange={(checked) => onTrackBatchesChange?.(checked)}
            disabled={trackBatchesLocked || disableEnableTracking}
            aria-describedby="track-batches-hint"
          />
        </div>
        {disableEnableTracking && <p className="mt-2 text-sm text-muted-foreground">{t("offline.trackingRequiresConnection")}</p>}
        {trackBatches && trackBatchesLocked ? (
          <p className="mt-2 text-xs text-muted-foreground">
            {t("items.form.trackBatchesLockedHint")}
          </p>
        ) : null}
      </div>

      {trackBatches ? (
        <div>
          <Label>{t("items.form.quantity")}</Label>
          <p className="mt-1 rounded-md border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
            {t("items.form.trackBatchesQuantityHint", { quantity: Number(form.watch("quantity") ?? 0) })}
          </p>
        </div>
      ) : (
        <div>
          <Label htmlFor="quantity">{t("items.form.quantity")}</Label>
          <Input
            id="quantity"
            type="number"
            min={0}
            {...form.register("quantity")}
          />
          {form.formState.errors.quantity && (
            <p role="alert" className="mt-1 text-sm text-destructive">
              {t(`items.form.validation.${form.formState.errors.quantity.message}`)}
            </p>
          )}
        </div>
      )}

      <fieldset className="grid gap-4 rounded-md border p-4 sm:grid-cols-2">
        <legend className="px-1 text-sm font-medium">{t("inventory.settings.title")}</legend>
        {(["unit", "pack_size", "min_quantity", "target_quantity"] as const).map((field) => {
          const error = form.formState.errors[field]
          return (
            <div key={field} className="space-y-1">
              <Label htmlFor={field}>{t(`inventory.settings.${field}`)}</Label>
              <Input
                id={field}
                type={field === "unit" ? "text" : "number"}
                min={field === "pack_size" ? 1 : 0}
                max={field === "unit" ? undefined : 2147483647}
                maxLength={field === "unit" ? 32 : undefined}
                aria-invalid={!!error}
                aria-describedby={error ? `${field}-error` : undefined}
                {...form.register(field)}
              />
              {error && <p id={`${field}-error`} role="alert" className="text-sm text-destructive">{t("inventory.settings.invalid")}</p>}
            </div>
          )
        })}
      </fieldset>

      <div>
        <Label htmlFor="cost">{t("items.form.cost")}</Label>
        {trackBatches ? <p className="text-xs text-muted-foreground">{t("items.form.batchCostHint")}</p> : null}
        <Input
          id="cost"
          inputMode="decimal"
          placeholder="0.00"
          {...form.register("cost")}
        />
        <p className="mt-1 text-xs text-muted-foreground">
          {t("items.form.costHint", { symbol: currencySymbol })}
        </p>
        {form.formState.errors.cost && (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {t(`items.form.validation.${form.formState.errors.cost.message}`)}
          </p>
        )}
      </div>

      <div>
        <Label>{t("items.form.tags")}</Label>
        <TagMultiSelect
          value={form.watch("tag_names")}
          onChange={(next) => form.setValue("tag_names", next)}
          suggestions={tagSuggestions}
        />
      </div>

      {customFields.length > 0 ? (
        <section className="space-y-3 rounded-md border p-4">
          <div>
            <h2 className="text-sm font-semibold">{t("items.form.customFields")}</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              {t("items.form.customFieldsDescription")}
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {customFields.map((field) => {
              const fieldPath = `custom_values.${field.id}` as const
              const fieldId = `custom-field-${field.id}`

              if (field.field_type === "bool") {
                return (
                  <div key={field.id} className="flex items-center gap-2 rounded-md border px-3 py-2">
                    <Checkbox
                      id={fieldId}
                      checked={form.watch(fieldPath) === true}
                      onCheckedChange={(checked) => {
                        form.setValue(fieldPath, checked === true, { shouldDirty: true })
                      }}
                    />
                    <Label htmlFor={fieldId} className="leading-5">
                      {field.name}
                    </Label>
                  </div>
                )
              }

              const inputType =
                field.field_type === "number"
                  ? "number"
                  : field.field_type === "date"
                    ? "date"
                    : "text"
              const registerOptions =
                field.field_type === "number"
                  ? {
                      setValueAs: (value: string) =>
                        value.trim() === "" ? null : Number(value),
                    }
                  : {
                      setValueAs: (value: string) => (value.trim() === "" ? null : value),
                    }

              return (
                <div key={field.id}>
                  <Label htmlFor={fieldId}>{field.name}</Label>
                  <Input
                    id={fieldId}
                    type={inputType}
                    {...form.register(fieldPath, registerOptions)}
                  />
                </div>
              )
            })}
          </div>
        </section>
      ) : null}

      <div>
        <Label htmlFor="notes">{t("items.form.notes")}</Label>
        <Textarea id="notes" rows={2} {...form.register("notes")} />
      </div>

      {showSharing ? (
        <NewItemSharing
          householdId={form.watch("household_id")}
          hideCost={form.watch("hide_cost") ?? false}
          hideNotes={form.watch("hide_notes") ?? false}
          onHousehold={(value) => form.setValue("household_id", value, { shouldDirty: true })}
          onHideCost={(value) => form.setValue("hide_cost", value, { shouldDirty: true })}
          onHideNotes={(value) => form.setValue("hide_notes", value, { shouldDirty: true })}
        />
      ) : null}

      <div>
        <Label>{t("items.form.image")}</Label>
        <ImageUpload
          disabled={!online}
          imageId={form.watch("image_id") ?? null}
          onChange={(id) => form.setValue("image_id", id)}
        />
        {!online && <p className="mt-2 text-sm text-muted-foreground">{t("offline.requiresConnection")}</p>}
        <div className="mt-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11"
            disabled={!online || aiBusy || !form.watch("image_id")}
            onClick={runAiSuggest}
          >
            {aiBusy ? t("items.form.aiRecognizing") : <><Sparkles className="mr-1 h-4 w-4" />{t("items.form.aiRecognize")}</>}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-t pt-4">
        <Button type="submit" disabled={submitting}>
          {submitting ? t("items.form.saving") : t(showSharing && form.watch("household_id") ? "sharePreview.open" : "items.form.save")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("items.form.cancel")}
        </Button>
      </div>
      {draftToShare ? (
        <SharePreviewDialog
          request={{
            household_id: draftToShare.household_id,
            draft: {
              ...createBody(draftToShare),
              ...(draftToShare.hide_cost && { cost: undefined }),
              ...(draftToShare.hide_notes && { notes: undefined }),
            },
          }}
          offlineDraft={viewAsHousehold(draftToShare)}
          onClose={() => setDraftToShare(null)} submitting={submitting} confirmation="create"
          onConfirm={async () => {
            await onSubmit(draftToShare)
            setDraftToShare(null)
          }}
        />
      ) : null}
    </form>
  )
}
