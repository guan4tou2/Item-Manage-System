"use client"
import { useState } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { PasswordField, focusFirstInvalid } from "@/components/settings/form-field"
import { Button } from "@/components/ui/button"
import { useApiFormErrors } from "@/lib/api/use-api-error"
import { useChangePassword } from "@/lib/hooks/use-profile"

const FIELD_IDS = ["password-current", "password-new", "password-confirm"] as const
type Errors = { current?: string; next?: string; confirm?: string }

/** 變更密碼：送出時才驗證，錯誤顯示在欄位下方；失敗保留已填內容。 */
export function PasswordForm() {
  const t = useTranslations()
  const change = useChangePassword()
  const toFormErrors = useApiFormErrors()
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const [errors, setErrors] = useState<Errors>({})
  const [formError, setFormError] = useState<string | null>(null)

  const show = (value: Errors) => {
    setErrors(value)
    focusFirstInvalid(FIELD_IDS, {
      "password-current": value.current,
      "password-new": value.next,
      "password-confirm": value.confirm,
    })
  }

  // 兩次輸入不一致是邊打邊看得出來的錯：即時標在欄位下，並先擋住送出（不必送出才知道）
  const mismatch = next !== "" && confirm !== "" && confirm !== next

  const submit = async () => {
    if (change.isPending || mismatch) return
    setFormError(null)
    const local: Errors = {}
    if (!current) local.current = t("errors.field.missing")
    if (!next) local.next = t("errors.field.missing")
    else if (next.length < 8) local.next = t("errors.field.tooShort", { min: 8 })
    if (!confirm) local.confirm = t("errors.field.missing")
    else if (next && confirm !== next) local.confirm = t("settings.password.mismatch")
    if (local.current || local.next || local.confirm) return show(local)
    try {
      await change.mutateAsync({ current_password: current, new_password: next })
      toast.success(t("settings.password.saved"), { description: t("settings.password.savedOtherDevices") })
      setCurrent("")
      setNext("")
      setConfirm("")
      setErrors({})
    } catch (error) {
      const { fields, form } = toFormErrors(error, {
        fields: ["current", "next"],
        aliases: { current_password: "current", new_password: "next" },
        codes: { "current_password incorrect": "current" },
        fallback: t("settings.password.saveFailed"),
      })
      show(fields)
      setFormError(form[0] ?? null)
    }
  }

  const clear = (key: keyof Errors) => setErrors((value) => ({ ...value, [key]: undefined }))

  return (
    <form method="post"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      className="max-w-md space-y-4"
    >
      <PasswordField
        id="password-current"
        label={t("settings.password.current")}
        autoComplete="current-password"
        value={current}
        error={errors.current}
        onChange={(event) => {
          setCurrent(event.target.value)
          clear("current")
        }}
      />
      <PasswordField
        id="password-new"
        label={t("settings.password.new")}
        autoComplete="new-password"
        maxLength={128}
        value={next}
        error={errors.next}
        hint={t("settings.password.lengthHint")}
        onChange={(event) => {
          setNext(event.target.value)
          clear("next")
        }}
      />
      <PasswordField
        id="password-confirm"
        label={t("settings.password.confirm")}
        autoComplete="new-password"
        maxLength={128}
        value={confirm}
        error={mismatch ? t("settings.password.mismatch") : errors.confirm}
        onChange={(event) => {
          setConfirm(event.target.value)
          clear("confirm")
        }}
      />
      {formError ? (
        <p role="alert" className="text-sm text-destructive">
          {formError}
        </p>
      ) : null}
      <Button type="submit" disabled={change.isPending || mismatch} aria-busy={change.isPending}>
        {t("settings.password.save")}
      </Button>
    </form>
  )
}
