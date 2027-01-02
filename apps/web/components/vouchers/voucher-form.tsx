"use client"

import { useQueryClient } from "@tanstack/react-query"
import { Plus, X } from "lucide-react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useRef, useState, type FormEvent } from "react"

import { ErrorSummary } from "@/components/common/error-summary"
import { ImageUpload } from "@/components/items/image-upload"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import {
  createVoucher, readVoucherImage, updateVoucher, type Voucher, type VoucherCode, type VoucherInput,
} from "@/lib/api/vouchers"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useAccessToken } from "@/lib/auth/use-auth"
import { daysFromToday } from "@/lib/format/date"
import { useGroups } from "@/lib/hooks/use-groups"
import { useItemAudience } from "@/lib/hooks/use-item-audience"
import { useVouchers } from "@/lib/hooks/use-vouchers"

const MAX_CODES = 6
const REMIND_DAYS = [0, 1, 3, 7, 14, 30]
type Uses = "once" | "many" | "unlimited"
/** `read` 是圖片上原本的格式：改成別種顯示方式後還能選回來。 */
type Row = VoucherCode & { read?: VoucherCode["format"] }
const COMMON: VoucherCode["format"][] = ["code128", "qrcode", "text"]
type ReadState = "idle" | "reading" | "found" | "none" | "failed"

const withOriginal = (code: VoucherCode): Row => ({ ...code, read: code.format })

function usesKind(total: number | null | undefined): Uses {
  return total === null ? "unlimited" : (total ?? 1) > 1 ? "many" : "once"
}

/** 新增與編輯票券。先放截圖，條碼由伺服器讀出來；讀不到也能存，原圖照樣可以出示。 */
export function VoucherForm({ voucher }: { voucher?: Voucher }) {
  const t = useTranslations("vouchers")
  const router = useRouter()
  const queryClient = useQueryClient()
  const token = useAccessToken()
  const describe = useApiErrorMessage()
  const me = useAuthStore((state) => state.user?.id)
  const groups = (useGroups().data ?? []).filter((group) => group.my_role !== "viewer")
  const stores = [...new Set((useVouchers().data ?? []).flatMap((row) => row.store ?? []))]

  const [name, setName] = useState(voucher?.name ?? "")
  const [store, setStore] = useState(voucher?.store ?? "")
  const [imageId, setImageId] = useState(voucher?.image_id ?? null)
  const [uploading, setUploading] = useState<"idle" | "busy" | "failed">("idle")
  const [codes, setCodes] = useState<Row[]>(() => ((voucher?.codes ?? []) as VoucherCode[]).map(withOriginal))
  const [expiresOn, setExpiresOn] = useState(voucher?.expires_on ?? "")
  const [remindDays, setRemindDays] = useState(voucher ? voucher.remind_days : 7)
  const [uses, setUses] = useState<Uses>(usesKind(voucher?.uses_total))
  const [usesTotal, setUsesTotal] = useState(String(Math.max(2, voucher?.uses_total ?? 2)))
  const [note, setNote] = useState(voucher?.note ?? "")
  const [chosen, setChosen] = useState<string | null | undefined>(voucher ? voucher.household_id : undefined)
  const audience = useItemAudience(null, [], chosen)
  const [read, setRead] = useState<ReadState>("idle")
  const [saving, setSaving] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState("")
  /** 從目前這張圖讀到的號碼；換圖時只換掉它們，自己輸入的留著。 */
  const [fromImage, setFromImage] = useState<string[]>([])
  const reading = useRef(0)

  const total = Number(usesTotal)
  const badTotal = uses === "many" && (!Number.isInteger(total) || total < 2 || total > 999)
  const problems = [
    ...(name.trim() ? [] : [{ fieldId: "voucher-name", message: t("nameRequired") }]),
    ...(badTotal ? [{ fieldId: "voucher-uses-total", message: t("usesTotalInvalid") }] : []),
  ]
  const nameError = submitted && !name.trim()

  const onImage = async (next: string | null) => {
    setImageId(next)
    const turn = ++reading.current
    const keep = (rows: Row[]) =>
      rows.filter((row) => row.value.trim() && !fromImage.includes(row.value))
    if (next === null) {
      setCodes(keep)
      setFromImage([])
      setRead("idle")
      return
    }
    setRead("reading")
    try {
      const found = await readVoucherImage(next, token)
      if (turn !== reading.current) return
      setCodes((rows) => {
        const kept = keep(rows)
        return [...kept, ...found.filter((code) => !kept.some((row) => row.value === code.value)).map(withOriginal)].slice(0, MAX_CODES)
      })
      setFromImage(found.map((code) => code.value))
      setRead(found.length ? "found" : "none")
    } catch {
      if (turn === reading.current) setRead("failed")
    }
  }

  const setCode = (index: number, change: Partial<VoucherCode>) =>
    setCodes((rows) => rows.map((row, at) => (at === index ? { ...row, ...change } : row)))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSubmitted(true)
    setError("")
    if (problems.length || uploading !== "idle" || read === "reading") return
    setSaving(true)
    const body: VoucherInput = {
      name, store, codes: codes.filter((code) => code.value.trim()).map(({ value, format }) => ({ value, format })), image_id: imageId, note,
      expires_on: expiresOn || null, remind_days: remindDays,
      uses_total: uses === "once" ? 1 : uses === "many" ? total : null,
    }
    // 只有建立的人能改給誰看；沒選過就由伺服器決定，與畫面上顯示的規則相同
    if (!voucher || voucher.owner_id === me) {
      if (audience.household !== undefined) body.household_id = audience.household
    }
    try {
      const saved = voucher ? await updateVoucher(voucher.id, body, token) : await createVoucher(body, token)
      queryClient.setQueryData(["vouchers", saved.id], saved)
      void queryClient.invalidateQueries({ queryKey: ["vouchers"], exact: true })
      router.replace(`/vouchers/${saved.id}` as never)
    } catch (failure) {
      setError(describe(failure, t("saveFailed")))
      setSaving(false)
    }
  }

  const past = Boolean(expiresOn) && daysFromToday(expiresOn) < 0
  const canChooseAudience = groups.length > 0 && (!voucher || voucher.owner_id === me)

  return (
    <form method="post" noValidate onSubmit={(event) => void submit(event)} className="space-y-6">
      {submitted ? <ErrorSummary errors={problems} /> : null}

      <section aria-labelledby="voucher-image-heading" className="space-y-2">
        <h2 id="voucher-image-heading" className="text-base font-semibold">{t("imageHeading")}</h2>
        <p className="max-w-measure text-sm text-muted-foreground">{t("imageHint")}</p>
        <ImageUpload
          label={t("imageHeading")} imageId={imageId}
          onChange={(next) => void onImage(next)} onStateChange={setUploading}
        />
        <p role="status" className="text-sm">
          {read === "reading" ? t("reading")
            : read === "found" ? t("readFound", { count: fromImage.length })
              : read === "none" ? t("readNone") : read === "failed" ? t("readFailed") : null}
        </p>
      </section>

      <section aria-labelledby="voucher-codes-heading" className="space-y-3">
        <h2 id="voucher-codes-heading" className="text-base font-semibold">{t("codesHeading")}</h2>
        {codes.map((code, index) => (
          <div key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_11rem_auto]">
            <div className="min-w-0 space-y-1">
              <Label htmlFor={`voucher-code-${index}`}>{t("codeLabel", { number: index + 1 })}</Label>
              <Input
                id={`voucher-code-${index}`} value={code.value} maxLength={1000} autoComplete="off" spellCheck={false}
                className="font-mono" onChange={(event) => setCode(index, { value: event.target.value })}
              />
            </div>
            <div className="order-last col-span-2 sm:order-none sm:col-span-1">
              <Select value={code.format} onValueChange={(format: VoucherCode["format"]) => setCode(index, { format })}>
                <SelectTrigger className="w-full" aria-label={t("codeFormat", { number: index + 1 })}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {code.read && !COMMON.includes(code.read) ? <SelectItem value={code.read}>{t("format.original")}</SelectItem> : null}
                  {COMMON.map((format) => <SelectItem key={format} value={format}>{t(`format.${format as "code128"}`)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <Button
              type="button" variant="ghost" size="icon" className="size-11" aria-label={t("removeCode", { number: index + 1 })}
              onClick={() => setCodes((rows) => rows.filter((_, at) => at !== index))}
            >
              <X aria-hidden />
            </Button>
          </div>
        ))}
        {codes.length < MAX_CODES ? (
          <Button type="button" variant="outline" onClick={() => setCodes((rows) => [...rows, { value: "", format: "code128" }])}>
            <Plus aria-hidden />
            {t("addCode")}
          </Button>
        ) : null}
      </section>

      <section aria-labelledby="voucher-details-heading" className="space-y-4">
        <h2 id="voucher-details-heading" className="text-base font-semibold">{t("detailsHeading")}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="voucher-name">{t("name")}</Label>
            <Input
              id="voucher-name" value={name} maxLength={100} placeholder={t("namePlaceholder")} required
              aria-invalid={nameError || undefined} aria-describedby={nameError ? "voucher-name-error" : undefined}
              onChange={(event) => setName(event.target.value)}
            />
            {nameError ? <p id="voucher-name-error" className="text-sm text-destructive">{t("nameRequired")}</p> : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="voucher-store">{t("store")}</Label>
            <Input id="voucher-store" value={store} maxLength={60} list="voucher-stores" onChange={(event) => setStore(event.target.value)} />
            <datalist id="voucher-stores">{stores.map((value) => <option key={value} value={value} />)}</datalist>
          </div>
          <div className="space-y-2">
            <Label htmlFor="voucher-expires">{t("expiresOn")}</Label>
            <Input
              id="voucher-expires" type="date" value={expiresOn} aria-describedby={past ? "voucher-past" : undefined}
              onChange={(event) => setExpiresOn(event.target.value)}
            />
            {past ? <p id="voucher-past" className="text-sm text-warning">{t("pastDate")}</p> : null}
          </div>
          {expiresOn ? (
            <div className="space-y-2">
              <Label htmlFor="voucher-remind">{t("remind")}</Label>
              <Select
                value={remindDays === null ? "off" : String(remindDays)}
                onValueChange={(value) => setRemindDays(value === "off" ? null : Number(value))}
              >
                <SelectTrigger id="voucher-remind" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[...new Set([...REMIND_DAYS, ...(remindDays === null ? [] : [remindDays])])].sort((a, b) => a - b).map((days) => (
                    <SelectItem key={days} value={String(days)}>{days === 0 ? t("remindLastDay") : t("remindAhead", { days })}</SelectItem>
                  ))}
                  <SelectItem value="off">{t("remindOff")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="voucher-uses">{t("uses")}</Label>
            <Select value={uses} onValueChange={(value: Uses) => setUses(value)}>
              <SelectTrigger id="voucher-uses" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(["once", "many", "unlimited"] as const).map((value) => (
                  <SelectItem key={value} value={value}>{t(`usesKind.${value}`)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {uses === "many" ? (
            <div className="space-y-2">
              <Label htmlFor="voucher-uses-total">{t("usesTotal")}</Label>
              <Input
                id="voucher-uses-total" type="number" inputMode="numeric" min={2} max={999} value={usesTotal}
                aria-invalid={(submitted && badTotal) || undefined} onChange={(event) => setUsesTotal(event.target.value)}
              />
              {submitted && badTotal ? <p className="text-sm text-destructive">{t("usesTotalInvalid")}</p> : null}
            </div>
          ) : null}
          {canChooseAudience && audience.household !== undefined ? (
            <div className="space-y-2">
              <Label htmlFor="voucher-audience">{t("audience")}</Label>
              <Select value={audience.household ?? "me"} onValueChange={(value) => setChosen(value === "me" ? null : value)}>
                <SelectTrigger id="voucher-audience" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {groups.map((group) => <SelectItem key={group.id} value={group.id}>{t("sharedWith", { group: group.name })}</SelectItem>)}
                  <SelectItem value="me">{t("onlyMe")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor="voucher-note">{t("note")}</Label>
          <Textarea id="voucher-note" value={note} maxLength={500} rows={2} placeholder={t("notePlaceholder")} onChange={(event) => setNote(event.target.value)} />
        </div>
      </section>

      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => router.back()}>{t("cancel")}</Button>
        <Button type="submit" disabled={saving || uploading !== "idle" || read === "reading"}>
          {saving ? t("saving") : t("save")}
        </Button>
      </div>
    </form>
  )
}
