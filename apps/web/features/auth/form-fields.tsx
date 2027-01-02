"use client"

import { Eye, EyeOff, LoaderCircle } from "lucide-react"
import { useTranslations } from "next-intl"
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react"

import { ErrorSummary, type SummaryError } from "@/components/common/error-summary"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useHydrated } from "@/lib/hooks/use-hydrated"
import { cn } from "@/lib/utils"

/**
 * 登入、註冊、重設密碼與外部登入完成頁共用的欄位與錯誤處理（DESIGN.md §7.2 表單細則）。
 *
 * - 標籤常駐；格式要求寫在輸入框上方，送出前就看得到。
 * - 錯誤寫在欄位下方，以 `aria-invalid`、`aria-describedby` 關聯；不用瀏覽器原生的提示泡泡。
 * - 兩個以上欄位有錯時在表單頂端加 `ErrorSummary`，只有一個時焦點直接移到那個欄位。
 */

type InputProps = Omit<ComponentProps<typeof Input>, "id" | "name">

interface FieldProps extends InputProps {
  id: string
  name: string
  label: string
  /** 使用者可能違反的格式要求；不重複標籤。 */
  hint?: string
  error?: string
  /** 輸入框右側的控制項（顯示密碼）。 */
  trailing?: ReactNode
}

export function Field({ id, name, label, hint, error, trailing, className, ...input }: FieldProps) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ")
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <div className="relative">
        <Input
          id={id}
          name={name}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy || undefined}
          className={cn(
            "aria-[invalid=true]:border-destructive",
            trailing ? "pr-12" : null,
            className,
          )}
          {...input}
        />
        {trailing}
      </div>
      {error ? (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/** 使用者名稱：手機鍵盤不自動大寫、不自動校正。 */
export function UsernameField(props: FieldProps) {
  return <Field autoCapitalize="none" autoCorrect="off" spellCheck={false} {...props} />
}

/**
 * 密碼欄：可切換顯示、可貼上，`autoComplete` 由呼叫端指定（`current-password`／`new-password`）。
 * 送出表單時自動切回隱藏，避免密碼留在畫面上。
 */
export function PasswordField({ id, ...props }: Omit<FieldProps, "type" | "trailing">) {
  const t = useTranslations("auth")
  const [visible, setVisible] = useState(false)
  const wrapper = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const form = wrapper.current?.closest("form")
    if (!form) return
    const hide = () => setVisible(false)
    form.addEventListener("submit", hide)
    return () => form.removeEventListener("submit", hide)
  }, [])

  return (
    <div ref={wrapper} className="contents">
      <Field
        id={id}
        type={visible ? "text" : "password"}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        trailing={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-pressed={visible}
            aria-controls={id}
            className="absolute inset-y-0 right-0 text-muted-foreground hover:text-foreground"
            onClick={() => setVisible((current) => !current)}
          >
            {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            {/* 名稱來自內容而不是 aria-label：欄位的標籤查詢（getByLabel「密碼」）只會找到輸入框。 */}
            <span className="sr-only">{t("showPassword")}</span>
          </Button>
        }
        {...props}
      />
    </div>
  )
}

/** 不屬於任何欄位的錯誤（密碼錯誤、節流、連不上伺服器）。 */
export function FormAlert({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {children}
    </p>
  )
}

/**
 * 送出按鈕：送出中停用並顯示進度，標籤文字不變。
 * 程式還沒載入完時也停用：那時送出會變成瀏覽器原生的 POST，拿回一張空白表單（N-06）。
 * 預設按鈕停用時，在欄位裡按 Enter 也不會送出。
 */
export function SubmitButton({ pending, children }: { pending: boolean; children: ReactNode }) {
  const hydrated = useHydrated()
  return (
    <Button type="submit" disabled={pending || !hydrated} aria-busy={pending}>
      {pending ? <LoaderCircle aria-hidden className="animate-spin" /> : null}
      {children}
    </Button>
  )
}

/** 表單下方的文字連結；命中區 44px。 */
export const TEXT_LINK =
  "inline-flex min-h-11 items-center rounded-sm text-sm text-primary underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"

export interface FormFeedback<Name extends string> {
  fields: Partial<Record<Name, string>>
  form: string | null
  /** 顯示一組新的錯誤並移動焦點；沒有欄位錯誤時焦點移到 `focus`（預設不動）。 */
  show: (next: { fields?: Partial<Record<Name, string>>; form?: string | null; focus?: Name }) => void
  /** 使用者修改欄位後立即消除該欄位的錯誤。 */
  clearField: (name: Name) => void
  clear: () => void
  /** 放在表單頂端；兩個以上欄位有錯時才會出現。 */
  summary: ReactNode
}

/**
 * 表單的錯誤狀態。`order` 決定摘要與焦點的順序，`ids`、`labels` 對應各欄位的輸入元件與顯示名稱。
 */
export function useFormFeedback<Name extends string>(config: {
  order: readonly Name[]
  ids: Record<Name, string>
  labels: Record<Name, string>
}): FormFeedback<Name> {
  const [fields, setFields] = useState<Partial<Record<Name, string>>>({})
  const [form, setForm] = useState<string | null>(null)
  const [focus, setFocus] = useState<{ id: string; tick: number } | null>(null)
  const [summarised, setSummarised] = useState(false)
  const { order, ids, labels } = config

  useEffect(() => {
    if (focus) document.getElementById(focus.id)?.focus()
  }, [focus])

  const show = useCallback<FormFeedback<Name>["show"]>(
    (next) => {
      const nextFields: Partial<Record<Name, string>> = next.fields ?? {}
      const invalid = order.filter((name) => nextFields[name])
      setFields(nextFields)
      setForm(next.form ?? null)
      // 多個欄位有錯：摘要出現時自己取得焦點。只有一個：直接到那個欄位。
      setSummarised(invalid.length > 1)
      const target = invalid.length === 1 ? invalid[0] : invalid.length === 0 ? next.focus : undefined
      setFocus(target ? { id: ids[target], tick: Date.now() } : null)
    },
    [order, ids],
  )

  const clearField = useCallback((name: Name) => {
    setFields((current) => {
      if (!current[name]) return current
      const rest = { ...current }
      delete rest[name]
      return rest
    })
  }, [])

  const clear = useCallback(() => {
    setFields({})
    setForm(null)
    setSummarised(false)
  }, [])

  const errors: SummaryError[] = order.flatMap((name) => {
    const message = fields[name]
    return message ? [{ label: labels[name], message, fieldId: ids[name] }] : []
  })

  return {
    fields,
    form,
    show,
    clearField,
    clear,
    summary: summarised && errors.length > 0 ? <ErrorSummary errors={errors} /> : null,
  }
}
