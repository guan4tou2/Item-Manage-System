"use client"
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { QueryBlock } from "@/components/common/block-state"
import { TextField, focusFirstInvalid } from "@/components/settings/form-field"
import { Button } from "@/components/ui/button"
import { useApiFormErrors } from "@/lib/api/use-api-error"
import { useMe, useUpdateProfile } from "@/lib/hooks/use-profile"

const FIELD_IDS = ["profile-email", "profile-username"] as const
type Errors = { email?: string; username?: string }

/** 個人資料：電子郵件與使用者名稱。伺服器的驗證結果顯示在對應欄位下方。 */
export function ProfileForm() {
  const t = useTranslations()
  const me = useMe()
  const update = useUpdateProfile()
  const toFormErrors = useApiFormErrors()
  const [email, setEmail] = useState("")
  const [username, setUsername] = useState("")
  const [errors, setErrors] = useState<Errors>({})
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (me.data) {
      setEmail(me.data.email)
      setUsername(me.data.username)
    }
  }, [me.data])

  const show = (next: Errors) => {
    setErrors(next)
    focusFirstInvalid(FIELD_IDS, { "profile-email": next.email, "profile-username": next.username })
  }

  const submit = async () => {
    if (update.isPending) return
    setFormError(null)
    const local: Errors = {}
    if (!email.trim()) local.email = t("errors.field.missing")
    const name = username.trim()
    if (!name) local.username = t("errors.field.missing")
    else if (name.length < 3) local.username = t("errors.field.tooShort", { min: 3 })
    if (local.email || local.username) return show(local)
    try {
      await update.mutateAsync({ email: email.trim(), username: name })
      setErrors({})
      toast.success(t("settings.profile.saved"))
    } catch (error) {
      const { fields, form } = toFormErrors(error, {
        fields: ["email", "username"],
        codes: { "email already taken": "email", "username already taken": "username" },
        fallback: t("settings.profile.saveFailed"),
      })
      show(fields)
      setFormError(form[0] ?? null)
    }
  }

  return (
    <QueryBlock query={me} loadingRows={2}>
      {() => (
        <form method="post"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
          className="max-w-md space-y-4"
        >
          <TextField
            id="profile-email"
            label={t("settings.profile.email")}
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            error={errors.email}
            onChange={(event) => {
              setEmail(event.target.value)
              setErrors((current) => ({ ...current, email: undefined }))
            }}
          />
          <TextField
            id="profile-username"
            label={t("settings.profile.username")}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={50}
            value={username}
            error={errors.username}
            hint={t("settings.profile.usernameHint")}
            onChange={(event) => {
              setUsername(event.target.value)
              setErrors((current) => ({ ...current, username: undefined }))
            }}
          />
          {formError ? (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          ) : null}
          <Button type="submit" disabled={update.isPending} aria-busy={update.isPending}>
            {t("settings.profile.save")}
          </Button>
        </form>
      )}
    </QueryBlock>
  )
}
