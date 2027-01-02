"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { ChevronDown, Loader2, Minus, Plus } from "lucide-react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useEffect, useId, useRef, useState, type BaseSyntheticEvent, type ReactNode } from "react"
import { useForm, type FieldErrors, type Path } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"

import { createBody } from "@/lib/offline/steps"
import { useOnline } from "@/lib/offline/runtime"
import { LocationSelect } from "@/components/locations/location-select"

import { showAiEntry } from "@/components/ai/ai-availability"
import { useAiStatus } from "@/components/ai/use-ai-status"
import { CategorySelect, findCategoryByName } from "@/components/categories/category-select"
import { ErrorSummary, type SummaryError } from "@/components/common/error-summary"
import { BarcodeSourceNote } from "@/components/scan/barcode-source-note"
import { SharePreviewDialog, type SharePreview } from "./share-preview-dialog"
import { NewItemSharing } from "./new-item-sharing"
import { ImageUpload } from "./image-upload"
import { discardItemDraft, readItemDraft, writeItemDraft } from "./item-draft"
import { TagMultiSelect } from "./tag-multi-select"
import { useKeyboardInset } from "./use-keyboard-inset"
import { SameNameHint } from "./same-name-hint"
import { useToastsClearOf } from "./use-lift-toasts"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { suggestFromImage } from "@/lib/api/ai"
import type { CategoryTreeNode } from "@/lib/api/categories"
import type { CustomFieldRead, ItemTemplateRead } from "@/lib/api/customization"
import type { LocationRead } from "@/lib/api/locations"
import { useApiErrorMessage, useApiFormErrors } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { CURRENCY_SYMBOLS, type Currency } from "@/lib/format/currency"
import { useBarcodeLookup } from "@/lib/hooks/use-barcode-lookup"
import { useGroups } from "@/lib/hooks/use-groups"
import { COST_PATTERN, itemCostPayload } from "@/lib/items/cost"
import { usePreferences } from "@/lib/preferences/use-preferences"
import { canonicalizeBarcode, isBarcodeLike } from "@/lib/scan/barcode"
import { suggestionFromLookup, type BarcodeSuggestion } from "@/lib/scan/barcode-suggestion"
import { cn } from "@/lib/utils"

const customValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()])
const INT_MAX = 2147483647

/** 全形數字（１２）與頭尾空白都當成一般數字輸入。 */
function toNumberInput(value: unknown): unknown {
  if (typeof value !== "string") return value
  const text = value.normalize("NFKC").trim()
  return text === "" ? undefined : Number(text)
}

const optionalStockQuantity = z.preprocess(
  (value) => {
    const parsed = toNumberInput(value)
    return parsed === undefined ? null : parsed
  },
  z.number({ error: "stockQuantityInvalid" }).int("stockQuantityInvalid").min(0, "stockQuantityInvalid").max(INT_MAX, "stockQuantityInvalid").nullish(),
)

export const itemFormSchema = z.object({
  name: z.string().trim().min(1, "nameRequired").max(200, "nameMax"),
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
    toNumberInput,
    z.coerce
      .number({ error: "quantityRequired" })
      .int("quantityInteger")
      .min(0, "quantityMin")
      .max(INT_MAX, "quantityMax"),
  ),
  unit: z.string().trim().max(32, "unitMax").optional(),
  pack_size: z.preprocess(
    (value) => {
      const parsed = toNumberInput(value)
      return parsed === undefined ? 1 : parsed
    },
    z.number({ error: "packSizeInvalid" }).int("packSizeInvalid").min(1, "packSizeInvalid").max(INT_MAX, "packSizeInvalid").optional(),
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
  /** 新增時填的到期日：有填就開啟批次追蹤，並成為第一批的到期日。 */
  expiry_date: z.string().optional(),
})
// zod 4：表單內部狀態是 schema 的輸入型別（quantity 經 preprocess／coerce 前為 unknown），
// 送出時才是解析後的輸出型別。
type ItemFormInput = z.input<typeof itemFormSchema>
export type ItemFormValues = z.infer<typeof itemFormSchema>

/** 頁面想顯示成表單層級訊息的錯誤（已翻譯），例如離線佇列寫入失敗。 */
export class ItemFormMessageError extends Error {}

/** 伺服器會回報、且表單上有對應輸入的欄位。 */
const SERVER_FIELDS = [
  "name", "quantity", "unit", "location_id", "category_id", "expiry_date", "barcode", "image_id",
  "pack_size", "min_quantity", "target_quantity", "cost", "description", "tag_names", "notes",
] as const
type FieldName = (typeof SERVER_FIELDS)[number]
type SectionName = "more" | "stock" | "notes" | "custom" | "sharing"

const FIELD_SECTION: Partial<Record<FieldName, SectionName>> = {
  barcode: "more", image_id: "more",
  pack_size: "stock", min_quantity: "stock", target_quantity: "stock", cost: "stock",
  description: "notes", tag_names: "notes", notes: "notes",
}

interface Props {
  defaultValues: ItemFormValues
  /** 失敗時要 throw：表單會把伺服器的驗證結果放回對應欄位，並保留已填內容。 */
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
  /** 主要按鈕的文字（「儲存物品」「儲存變更」）。 */
  submitLabel?: string
  /** 草稿的鍵：有給時，未儲存的內容在重新整理、離開頁面或重新登入後會還原。 */
  draftKey?: string
  /** 新增時才有「到期日」欄位；編輯時到期日在物品頁的批次區塊管理。 */
  allowExpiryDate?: boolean
  /** 新增時：家裡已有同名物品就在名稱下方提醒。 */
  checkSameName?: boolean
  /** 名稱欄位自動取得焦點（新增頁）。 */
  autoFocusName?: boolean
  /** 放在送出列上方的選項，例如「儲存後接著新增下一件」。 */
  footer?: ReactNode
  /**
   * 不顯示的欄位：編輯家人分享的物品時，照片與批次追蹤只有擁有者能改，
   * 對自己隱藏的成本、備註則是看不到也改不到（RO-07）。
   */
  hidden?: ReadonlyArray<"image" | "tracking" | "cost" | "notes">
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

function filled(value: unknown) {
  return value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0)
}

function FormSection({ title, open, onToggle, children }: {
  title: string
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  const id = useId()
  return (
    <section className="border-t">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
          className="flex min-h-12 w-full items-center justify-between gap-3 rounded-sm py-2 text-left text-sm font-semibold focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="min-w-0">{title}</span>
          <ChevronDown aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground", open && "rotate-180")} />
        </button>
      </h2>
      <div id={id} hidden={!open} className="space-y-4 pb-5 pt-1">
        {children}
      </div>
    </section>
  )
}

export function ItemForm({
  defaultValues, onSubmit, onCancel, submitting,
  categories, locations, tagSuggestions, customFields = [], itemTemplates = [],
  trackBatches = false, trackBatchesLocked = false, disableEnableTracking = false, onTrackBatchesChange,
  barcodePrefill = null, showSharing = false, submitLabel, draftKey, allowExpiryDate = false, checkSameName = false,
  autoFocusName = false, footer, hidden = [],
}: Props) {
  const t = useTranslations()
  const online = useOnline()
  const token = useAccessToken()
  const prefs = usePreferences()
  const ai = useAiStatus()
  const groups = useGroups()
  const describe = useApiErrorMessage()
  const toFormErrors = useApiFormErrors()
  const keyboardInset = useKeyboardInset()
  // 送出列貼在底部：toast（例如連續新增時的「已新增」）要出現在它上方，不能蓋住按鈕
  const actionsRef = useRef<HTMLDivElement | null>(null)
  useToastsClearOf(actionsRef)
  const uid = useId()
  const currency = prefs.data?.currency ?? "TWD"
  const currencySymbol = CURRENCY_SYMBOLS[currency as Currency] ?? currency
  const [aiBusy, setAiBusy] = useState(false)
  const [draftToShare, setDraftToShare] = useState<(ItemFormValues & { household_id: string }) | null>(null)
  const [appliedTemplate, setAppliedTemplate] = useState<AppliedTemplateState | null>(null)
  const templateButtonRefs = useRef(new Map<number, HTMLButtonElement | null>())
  const initialValues = useRef({
    unit: "", pack_size: 1, min_quantity: undefined, target_quantity: undefined, expiry_date: "",
    ...defaultValues,
  })
  const form = useForm<ItemFormInput, unknown, ItemFormValues>({
    resolver: zodResolver(itemFormSchema),
    defaultValues: initialValues.current,
    shouldFocusError: false,
  })
  const errors = form.formState.errors
  const [formErrors, setFormErrors] = useState<string[]>([])
  const [showSummary, setShowSummary] = useState(false)
  const [restored, setRestored] = useState(false)
  const busy = useRef(false)
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** 表單有還沒儲存的內容：離開頁面前要提醒（RO-05）。 */
  const dirty = useRef(false)
  const [imageState, setImageState] = useState<"idle" | "busy" | "failed">("idle")
  const [lookupMiss, setLookupMiss] = useState(false)
  const [sending, setSending] = useState(false)
  const pending = submitting || sending

  const hasValue = (...names: Array<keyof ItemFormValues>) => names.some((name) => filled(defaultValues[name]))
  const [open, setOpen] = useState<Record<SectionName, boolean>>(() => ({
    more: hasValue("barcode", "image_id") || Boolean(barcodePrefill),
    stock: trackBatches || hasValue("min_quantity", "target_quantity", "cost") || (defaultValues.pack_size ?? 1) > 1,
    notes: hasValue("description", "tag_names", "notes"),
    custom: Object.values(defaultValues.custom_values ?? {}).some(filled),
    sharing: false,
  }))
  const toggle = (section: SectionName) => setOpen((current) => ({ ...current, [section]: !current[section] }))
  const reveal = (names: string[]) => {
    const sections = new Set<SectionName>()
    for (const name of names) {
      const section = FIELD_SECTION[name as FieldName] ?? (name.startsWith("custom_values") ? "custom" : undefined)
      if (section) sections.add(section)
    }
    if (sections.size > 0) {
      setOpen((current) => ({ ...current, ...Object.fromEntries([...sections].map((section) => [section, true])) }))
    }
  }

  // 未儲存的內容：重新整理、按到別的頁面、登入逾時之後回來都會還原（RO-05）
  useEffect(() => {
    if (!draftKey) return
    const draft = readItemDraft(draftKey)
    if (draft && !valuesEqual({ ...initialValues.current, ...draft }, initialValues.current)) {
      form.reset({ ...initialValues.current, ...draft }, { keepDefaultValues: true })
      reveal(Object.entries(draft).filter(([, value]) => filled(value)).map(([name]) => name))
      setRestored(true)
      dirty.current = true
    }
    const persist = (values: unknown) => {
      if (valuesEqual(values, initialValues.current)) discardItemDraft(draftKey)
      else writeItemDraft(draftKey, values)
    }
    const subscription = form.watch((values) => {
      dirty.current = !valuesEqual(values, initialValues.current)
      clearTimeout(draftTimer.current)
      draftTimer.current = setTimeout(() => {
        draftTimer.current = undefined
        persist(values)
      }, 300)
    })
    const resumeHref = window.location.pathname + window.location.search
    return () => {
      subscription.unsubscribe()
      // 最後幾個字還在等寫入：離開前先寫完，不然會少掉
      if (draftTimer.current !== undefined) {
        clearTimeout(draftTimer.current)
        draftTimer.current = undefined
        persist(form.getValues())
      }
      // 沒存就離開（點到底部導覽、返回）：內容已經留著，告訴使用者並給一步回來的路
      if (dirty.current) {
        dirty.current = false
        toast.info(t("items.form.draftKept"), {
          id: "item-draft-kept",
          action: { label: t("items.form.draftResume"), onClick: () => window.location.assign(resumeHref) },
        })
      }
    }
    // 只在掛載時還原一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey])

  // 重新整理或關閉分頁前，瀏覽器先問一次
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!dirty.current) return
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [])

  const clearDraft = () => {
    dirty.current = false
    if (!draftKey) return
    // 還在等待寫入的那一筆也要取消，否則儲存成功後草稿又被寫回去
    clearTimeout(draftTimer.current)
    draftTimer.current = undefined
    discardItemDraft(draftKey)
  }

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
      setLookupMiss(false)
      return
    }
    setLocalMatches(null)
    const suggestion = suggestionFromLookup(data)
    if (!suggestion) {
      setPrefill(null)
      // 查不到也要說一聲，不然按鈕只是回到原樣（RO-22）
      setLookupMiss(true)
      return
    }
    setLookupMiss(false)
    if (!form.getValues("name")) {
      form.setValue("name", suggestion.name, { shouldDirty: true })
    }
    if (!form.getValues("description") && suggestion.description) {
      form.setValue("description", suggestion.description, { shouldDirty: true })
      // 帶入的描述要看得到，才知道哪些內容不是自己打的
      setOpen((current) => ({ ...current, notes: true }))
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
      form.setError("barcode", { type: "server", message: t("items.form.barcodeInvalid") })
      return
    }
    form.clearErrors("barcode")
    form.setValue("barcode", canonical, { shouldDirty: true })
    setPrefill(null)
    setLocalMatches(null)
    // 同一個條碼再查一次時結果來自快取，effect 不會再跑，所以先保留原本的提示
    if (canonical !== lookupCode) setLookupMiss(false)
    setLookupCode(canonical)
  }

  /** 從照片讀到的到期日；使用者改過就不再提示核對。 */
  const [aiExpiry, setAiExpiry] = useState<string | null>(null)
  const runAiSuggest = async () => {
    const imageId = form.getValues("image_id")
    if (!imageId) return
    setAiBusy(true)
    try {
      const result = await suggestFromImage(imageId, token)
      form.setValue("name", result.name, { shouldDirty: true })
      if (result.description) form.setValue("description", result.description, { shouldDirty: true })
      const existing = form.getValues("tag_names") ?? []
      const merged = Array.from(new Set([...existing, ...result.tag_suggestions]))
      form.setValue("tag_names", merged, { shouldDirty: true })
      // 已經選好的分類與填好的到期日不覆蓋
      const category = result.category_suggestion ? findCategoryByName(categories, result.category_suggestion) : null
      if (category !== null && form.getValues("category_id") === null) {
        form.setValue("category_id", category, { shouldDirty: true })
      }
      const expiry = allowExpiryDate && !disableEnableTracking && !form.getValues("expiry_date") ? result.expiry_date : null
      if (expiry) {
        form.setValue("expiry_date", expiry, { shouldDirty: true })
        setAiExpiry(expiry)
      }
      reveal(["description", "tag_names"])
      // 到期日欄位在表單上方，按鈕這裡看不到，所以在提示裡說明。
      toast.success(expiry ? t("items.form.aiSuggestedExpiry", { date: expiry.replaceAll("-", "/") }) : t("items.form.aiSuggested"))
    } catch (e: unknown) {
      toast.error(describe(e, t("items.form.aiFailed")))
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
    reveal(appliedFields.map((field) => field.path))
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

  /** 送出：同一時間只會有一次；失敗時把伺服器的訊息放回欄位，已填內容原封不動。 */
  const send = async (values: ItemFormValues, event?: BaseSyntheticEvent) => {
    if (busy.current) return
    busy.current = true
    setSending(true)
    setFormErrors([])
    try {
      await onSubmit(values, event)
      clearDraft()
      setShowSummary(false)
      setRestored(false)
    } catch (error) {
      if (error instanceof ItemFormMessageError) {
        setFormErrors([error.message])
      } else {
        const mapped = toFormErrors(error, { fields: SERVER_FIELDS })
        for (const [name, message] of Object.entries(mapped.fields)) {
          form.setError(name as FieldName, { type: "server", message })
        }
        reveal(Object.keys(mapped.fields))
        setFormErrors(mapped.form)
      }
      setShowSummary(true)
    } finally {
      busy.current = false
      setSending(false)
    }
  }

  const onInvalid = (invalid: FieldErrors<ItemFormInput>) => {
    reveal(Object.keys(invalid))
    setFormErrors([])
    setShowSummary(true)
  }

  const errorText = (name: FieldName): string | undefined => {
    const error = errors[name]
    if (!error) return undefined
    if (error.type === "server") return String(error.message)
    const key = `items.form.validation.${String(error.message)}`
    return t.has(key as never) ? t(key as never) : t("items.form.validation.invalid")
  }
  const errorId = (name: FieldName) => `${uid}-${name}-error`
  const invalidProps = (name: FieldName, describedBy?: string) => {
    const hasError = Boolean(errors[name])
    const ids = [hasError ? errorId(name) : null, describedBy].filter(Boolean).join(" ")
    return { "aria-invalid": hasError || undefined, "aria-describedby": ids || undefined }
  }
  const fieldError = (name: FieldName) => {
    const message = errorText(name)
    return message ? <p id={errorId(name)} className="text-sm text-destructive">{message}</p> : null
  }

  const labels: Record<FieldName, string> = {
    name: t("items.form.name"), quantity: t("items.form.quantity"), unit: t("items.form.unit"),
    location_id: t("items.form.location"), category_id: t("items.form.category"),
    expiry_date: t("items.form.expiryDate"), barcode: t("items.form.barcode"), image_id: t("items.form.image"),
    pack_size: t("inventory.settings.pack_size"), min_quantity: t("inventory.settings.min_quantity"),
    target_quantity: t("inventory.settings.target_quantity"), cost: t("items.form.cost"),
    description: t("items.form.description"), tag_names: t("items.form.tags"), notes: t("items.form.notes"),
  }
  // 位置與圖片不是單一輸入元件，摘要裡只列文字，不做成連結
  const inputIds: Partial<Record<FieldName, string>> = {
    name: "name", quantity: "quantity", unit: "unit", category_id: "category",
    expiry_date: "expiry_date", barcode: "barcode", pack_size: "pack_size",
    min_quantity: "min_quantity", target_quantity: "target_quantity", cost: "cost", description: "description",
    tag_names: "tags", notes: "notes",
  }
  const fieldSummary: SummaryError[] = SERVER_FIELDS.flatMap((name) => {
    const message = errorText(name)
    return message ? [{ label: labels[name], message, fieldId: inputIds[name] }] : []
  })
  const summary: SummaryError[] = showSummary
    ? [...fieldSummary, ...formErrors.map((message) => ({ message }))]
    : []

  const quantity = form.watch("quantity")
  const itemName = form.watch("name") ?? ""
  const stepQuantity = (delta: number) => {
    const current = Number(toNumberInput(String(quantity ?? "")) ?? 0)
    const next = Math.max(0, (Number.isFinite(current) ? Math.trunc(current) : 0) + delta)
    form.setValue("quantity", next, { shouldDirty: true, shouldValidate: Boolean(errors.quantity) })
  }
  const expiryDate = form.watch("expiry_date")
  const tracking = trackBatches || Boolean(allowExpiryDate && expiryDate)
  const imageId = form.watch("image_id") ?? null
  const writableGroups = groups.data?.filter((group) => group.my_role !== "viewer")
  const canShare = showSharing && Boolean(writableGroups?.length)
  // 分享範圍沒有動過（undefined）時才用預設：先看位置所在的樹共用給誰，再看偏好設定（N-04）。
  // 放進家人共用的位置卻預設私人，家人在自己的冰箱裡會看不到它，還不能收回共用。
  const chosenHousehold = form.watch("household_id")
  const shareable = (id: string | null | undefined) =>
    id && (!writableGroups || writableGroups.some((group) => group.id === id)) ? id : null
  const locationId = form.watch("location_id")
  const locationHousehold = shareable(locations.find((entry) => entry.id === locationId)?.household_id)
  const household = chosenHousehold !== undefined
    ? chosenHousehold
    : locationHousehold ?? (writableGroups ? shareable(prefs.data?.default_household_id) : null)
  const sharing = showSharing && Boolean(household)
  const nameField = form.register("name")

  return (
    <form method="post"
      noValidate
      onSubmit={form.handleSubmit((values, event) => {
        // 照片沒傳上去時不能照樣回報「已新增」（RO-06）：先讓使用者決定重選或不附
        if (imageState === "failed") {
          form.setError("image_id", { type: "server", message: t("items.form.imageNotUploaded") })
          reveal(["image_id"])
          setFormErrors([])
          setShowSummary(true)
          return
        }
        // 到期日屬於第一批：數量 0 就沒有批次可以掛（伺服器同樣會拒絕）。
        // 只開批次追蹤、數量 0 是「還沒進貨」，可以存
        if (allowExpiryDate && values.expiry_date && values.quantity < 1) {
          form.setError("quantity", { type: "server", message: t("items.form.validation.trackQuantityMin") })
          setFormErrors([])
          setShowSummary(true)
          return
        }
        if (showSharing && household) {
          setDraftToShare({ ...values, household_id: household })
          return
        }
        return send(showSharing ? { ...values, household_id: null } : values, event)
      }, onInvalid)}
      className="w-full min-w-0 space-y-5"
      aria-label={t("items.form.formLabel")}
    >
      {/* 沒有欄位可修正時（連不上、伺服器錯誤），標題說「沒有儲存」而不是「有欄位需要修正」 */}
      <ErrorSummary errors={summary} title={fieldSummary.length === 0 ? t("items.form.saveFailed") : undefined} />

      {restored ? (
        <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          {t("items.form.draftRestored")}
          <Button
            type="button"
            variant="link"
            className="min-h-11 px-0"
            onClick={() => {
              form.reset(initialValues.current)
              clearDraft()
              setRestored(false)
              setShowSummary(false)
            }}
          >
            {t("items.form.draftDiscard")}
          </Button>
        </p>
      ) : null}

      {itemTemplates.length > 0 ? (
        <div className="space-y-2" role="group" aria-labelledby={`${uid}-templates`}>
          <p id={`${uid}-templates`} className="text-sm font-medium">{t("items.form.templates")}</p>
          <div className="flex flex-wrap gap-2">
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
                className="min-w-0"
                onClick={() => applyTemplate(template)}
              >
                {template.name}
              </Button>
            ))}
          </div>
          {appliedTemplate ? (
            <p role="status" className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
              {t("items.form.templateAppliedFields", {
                count: appliedTemplate.fields.length,
                fields: appliedTemplate.fields.map((field) => field.label).join(t("items.form.listSeparator")),
              })}
              <Button type="button" variant="link" className="min-h-11 px-0" onClick={clearAppliedTemplate}>
                {t("items.form.clearTemplateValues")}
              </Button>
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-2">
        <Label htmlFor="name">{t("items.form.name")}</Label>
        <Input
          id="name"
          autoComplete="off"
          enterKeyHint="next"
          autoFocus={autoFocusName}
          aria-required="true"
          {...invalidProps("name")}
          {...nameField}
        />
        {fieldError("name")}
        {checkSameName && itemName !== defaultValues.name ? <SameNameHint name={itemName} /> : null}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,9rem)] gap-3 sm:grid-cols-[15rem_12rem]">
        {trackBatchesLocked ? (
          <div className="space-y-2">
            <p><span className="text-sm font-medium leading-none">{t("items.form.quantity")}</span></p>
            <p className="flex min-h-11 items-center text-sm tabular-nums text-muted-foreground">
              {t("items.form.quantityFromBatches", { quantity: Number(quantity ?? 0) })}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {/* 開了批次追蹤：這個數字就是第一批，不會另外多出一批（RO-03） */}
            <Label htmlFor="quantity">
              {allowExpiryDate && tracking ? t("items.form.firstBatchQuantity") : t("items.form.quantity")}
            </Label>
            <div className="flex gap-1">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t("items.form.quantityDecrease")}
                disabled={Number(quantity ?? 0) <= 0}
                onClick={() => stepQuantity(-1)}
              >
                <Minus aria-hidden="true" />
              </Button>
              <Input
                id="quantity"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                className="min-w-0 flex-1 text-center tabular-nums"
                {...invalidProps("quantity")}
                {...form.register("quantity")}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t("items.form.quantityIncrease")}
                onClick={() => stepQuantity(1)}
              >
                <Plus aria-hidden="true" />
              </Button>
            </div>
            {fieldError("quantity")}
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="unit">{t("items.form.unit")}</Label>
          <Input
            id="unit"
            maxLength={32}
            autoComplete="off"
            placeholder={t("items.form.unitExample")}
            {...invalidProps("unit")}
            {...form.register("unit")}
          />
          {fieldError("unit")}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div role="group" aria-labelledby={`${uid}-location`} className="space-y-2">
          {/* <label> 是行內元素，列高跟著外層；群組標題包一層才會和旁邊的欄位對齊 */}
          <p id={`${uid}-location`}><span className="text-sm font-medium leading-none">{t("items.form.location")}</span></p>
          <LocationSelect
            value={form.watch("location_id") ?? null}
            onChange={(id) =>
              form.setValue("location_id", id, { shouldDirty: true, shouldTouch: true })
            }
            nodes={locations}
            noneText={t("items.form.locationNone")}
            label={t("items.form.location")}
            testId="item-location-select"
          />
          {fieldError("location_id")}
        </div>
        <div className="space-y-2">
          <Label htmlFor="category">{t("items.form.category")}</Label>
          <CategorySelect
            id="category"
            value={form.watch("category_id")}
            onChange={(id) => form.setValue("category_id", id, { shouldDirty: true })}
            categories={categories}
            invalid={Boolean(errors.category_id)}
            describedBy={errors.category_id ? errorId("category_id") : undefined}
            testId="item-category-select"
          />
          {fieldError("category_id")}
        </div>
      </div>

      {allowExpiryDate ? (
        <div className="space-y-2">
          <Label htmlFor="expiry_date">{t("items.form.expiryDate")}</Label>
          <Input
            id="expiry_date"
            type="date"
            className="sm:max-w-56"
            disabled={disableEnableTracking}
            {...invalidProps("expiry_date", `${uid}-expiry-hint`)}
            {...form.register("expiry_date")}
          />
          <p id={`${uid}-expiry-hint`} className="max-w-measure text-xs text-muted-foreground">
            {aiExpiry && expiryDate === aiExpiry ? `${t("items.form.aiExpiryCheck")} ` : null}
            {t(disableEnableTracking ? "offline.trackingRequiresConnection" : "items.form.expiryDateHint")}
          </p>
          {fieldError("expiry_date")}
        </div>
      ) : null}

      <div>
        <FormSection
          title={t("items.form.sectionMore")}
          open={open.more}
          onToggle={() => toggle("more")}
        >
          <div className="space-y-2">
            <Label htmlFor="barcode">{t("items.form.barcode")}</Label>
            <div className="flex gap-2">
              <Input
                id="barcode"
                inputMode="numeric"
                autoComplete="off"
                className="min-w-0 flex-1 font-mono"
                {...invalidProps("barcode")}
                {...form.register("barcode")}
              />
              <Button
                type="button"
                variant="outline"
                onClick={runBarcodeLookup}
                disabled={lookup.isFetching}
              >
                {lookup.isFetching
                  ? t("items.form.barcodeLookingUp")
                  : t("items.form.barcodeLookup")}
              </Button>
            </div>
            {fieldError("barcode")}
            {lookup.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {describe(lookup.error, t("items.form.barcodeLookupFailed"))}
              </p>
            ) : lookupMiss && !lookup.isFetching ? (
              <p data-testid="barcode-lookup-miss" role="status" className="text-sm text-muted-foreground">
                {t("items.form.barcodeNotFound")}
              </p>
            ) : null}
            {prefillSource ? (
              <p
                data-testid="barcode-prefill-source"
                role="status"
                className="text-xs text-muted-foreground"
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
              <div>
                <BarcodeSourceNote
                  source={prefill.source}
                  sourceUrl={prefill.sourceUrl}
                  showLabel={false}
                />
              </div>
            ) : null}
            {prefill?.mergedInto ? (
              <p data-testid="barcode-merged-notice" role="status" className="text-xs text-muted-foreground">
                {t("barcodeLookup.history.mergedIntro", { name: prefill.mergedInto.name })}{" "}
                <Link href={`/items/${prefill.mergedInto.id}` as never} className="underline">
                  {t("barcodeLookup.history.openMerged", { name: prefill.mergedInto.name })}
                </Link>
              </p>
            ) : null}
            {localMatches ? (
              <p data-testid="barcode-local-notice" role="status" className="text-sm">
                {t("items.form.barcodeLocalMatch", { count: localMatches.count })}{" "}
                <Link
                  href={`/items?q=${encodeURIComponent(localMatches.code)}` as never}
                  className="text-primary underline underline-offset-2"
                >
                  {t("items.form.barcodeLocalMatchLink")}
                </Link>
              </p>
            ) : null}
          </div>

          {hidden.includes("image") ? null : (
          <div role="group" aria-labelledby={`${uid}-image`} className="space-y-2">
            <p id={`${uid}-image`}><span className="text-sm font-medium leading-none">{t("items.form.image")}</span></p>
            <ImageUpload
              disabled={!online}
              imageId={imageId}
              label={t("items.form.image")}
              onChange={(id) => {
                form.setValue("image_id", id, { shouldDirty: true })
                form.clearErrors("image_id")
              }}
              onStateChange={(state) => {
                setImageState(state)
                if (state !== "failed") form.clearErrors("image_id")
              }}
            />
            {!online && <p className="text-sm text-muted-foreground">{t("offline.requiresConnection")}</p>}
            {imageId && showAiEntry(ai) ? (
              <Button
                type="button"
                variant="outline"
                disabled={!online || aiBusy}
                onClick={runAiSuggest}
              >
                {aiBusy ? t("items.form.aiRecognizing") : t("items.form.aiRecognize")}
              </Button>
            ) : null}
            {fieldError("image_id")}
          </div>
          )}
        </FormSection>

        <FormSection
          title={t("items.form.sectionStock")}
          open={open.stock}
          onToggle={() => toggle("stock")}
        >
          {hidden.includes("tracking") ? null : (
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <Label htmlFor="track-batches">{t("items.form.trackBatches")}</Label>
              <p id="track-batches-hint" className="mt-1 max-w-measure text-xs text-muted-foreground">
                {disableEnableTracking
                  ? t("offline.trackingRequiresConnection")
                  : tracking && trackBatchesLocked
                    ? t("items.form.trackBatchesLockedHint")
                    : t("items.form.trackBatchesHint")}
              </p>
            </div>
            <Switch
              id="track-batches"
              checked={tracking}
              onCheckedChange={(checked) => onTrackBatchesChange?.(checked)}
              disabled={trackBatchesLocked || disableEnableTracking || Boolean(allowExpiryDate && expiryDate)}
              aria-describedby="track-batches-hint"
            />
          </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            {(["pack_size", "min_quantity", "target_quantity"] as const).map((field) => (
              <div key={field} className="space-y-2">
                <Label htmlFor={field}>{t(`inventory.settings.${field}`)}</Label>
                <Input
                  id={field}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  className="tabular-nums"
                  {...invalidProps(field)}
                  {...form.register(field)}
                />
                {fieldError(field)}
              </div>
            ))}
          </div>

          {hidden.includes("cost") ? null : (
          <div className="space-y-2 sm:max-w-56">
            <Label htmlFor="cost">{t("items.form.costWithCurrency", { symbol: currencySymbol })}</Label>
            <Input
              id="cost"
              inputMode="decimal"
              autoComplete="off"
              className="tabular-nums"
              {...invalidProps("cost")}
              {...form.register("cost")}
            />
            {fieldError("cost")}
          </div>
          )}
        </FormSection>

        <FormSection
          title={t("items.form.sectionNotes")}
          open={open.notes}
          onToggle={() => toggle("notes")}
        >
          <div className="space-y-2">
            <Label htmlFor="description">{t("items.form.description")}</Label>
            <Textarea id="description" rows={2} {...invalidProps("description")} {...form.register("description")} />
            {fieldError("description")}
          </div>
          <div className="space-y-2">
            <Label htmlFor="tags">{t("items.form.tags")}</Label>
            <TagMultiSelect
              id="tags"
              value={form.watch("tag_names")}
              onChange={(next) => form.setValue("tag_names", next, { shouldDirty: true })}
              suggestions={tagSuggestions}
            />
            {fieldError("tag_names")}
          </div>
          {hidden.includes("notes") ? null : (
            <div className="space-y-2">
              <Label htmlFor="notes">{t("items.form.notes")}</Label>
              <Textarea id="notes" rows={2} {...invalidProps("notes")} {...form.register("notes")} />
              {fieldError("notes")}
            </div>
          )}
        </FormSection>

        {customFields.length > 0 ? (
          <FormSection
            title={t("items.form.customFields")}
            open={open.custom}
            onToggle={() => toggle("custom")}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {customFields.map((field) => {
                const fieldPath = `custom_values.${field.id}` as const
                const fieldId = `custom-field-${field.id}`

                if (field.field_type === "bool") {
                  return (
                    <div key={field.id} className="flex min-h-11 items-center gap-3">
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
                        setValueAs: (value: string | number | null) =>
                          value === null || String(value).trim() === "" ? null : Number(value),
                      }
                    : {
                        setValueAs: (value: string | null) =>
                          value === null || String(value).trim() === "" ? null : value,
                      }

                return (
                  <div key={field.id} className="space-y-2">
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
          </FormSection>
        ) : null}

        {showSharing ? (
          <div hidden={!canShare}>
            <FormSection
              title={t("household.sharing")}
              open={open.sharing || sharing}
              onToggle={() => toggle("sharing")}
            >
              <NewItemSharing
                householdId={household}
                fromLocation={chosenHousehold === undefined && locationHousehold !== null}
                hideCost={form.watch("hide_cost") ?? false}
                hideNotes={form.watch("hide_notes") ?? false}
                onHousehold={(value) => form.setValue("household_id", value, { shouldDirty: true })}
                onHideCost={(value) => form.setValue("hide_cost", value, { shouldDirty: true })}
                onHideNotes={(value) => form.setValue("hide_notes", value, { shouldDirty: true })}
              />
            </FormSection>
          </div>
        ) : null}
        <div className="border-t" />
      </div>

      {footer}

      <div
        ref={actionsRef}
        className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 -mx-4 flex items-center justify-end gap-2 border-t bg-canvas px-4 py-3 sm:-mx-6 sm:px-6 lg:bottom-0"
        style={keyboardInset > 0 ? { bottom: keyboardInset } : undefined}
        data-testid="item-form-actions"
      >
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            clearDraft()
            onCancel()
          }}
        >
          {t("items.form.cancel")}
        </Button>
        <Button
          type="submit"
          disabled={pending || imageState === "busy"}
          aria-busy={pending || undefined}
          className="min-w-32 flex-1 sm:flex-none"
        >
          {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          {sharing ? t("sharePreview.open") : submitLabel ?? t("items.form.save")}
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
          onClose={() => setDraftToShare(null)} submitting={pending} confirmation="create"
          onConfirm={async () => {
            await send(draftToShare)
            setDraftToShare(null)
          }}
        />
      ) : null}
    </form>
  )
}
