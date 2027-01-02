"use client"
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { QueryBlock } from "@/components/common/block-state"
import { PasswordField, TextField, focusFirstInvalid } from "@/components/settings/form-field"
import { Button } from "@/components/ui/button"
import { useApiFormErrors } from "@/lib/api/use-api-error"
import { useLoginMethods } from "@/lib/hooks/use-login-methods"
import { useMe, useUpdateProfile } from "@/lib/hooks/use-profile"

const FIELD_IDS = ["profile-email", "profile-password", "profile-username"] as const
type Errors = { email?: string; password?: string; username?: string }

/** 個人資料：電子郵件與使用者名稱。伺服器的驗證結果顯示在對應欄位下方。 */
export function ProfileForm() {
  const t = useTranslations()
  const me = useMe()
  const update = useUpdateProfile()
  const toFormErrors = useApiFormErrors()
  const [email, setEmail] = useState("")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const methods = useLoginMethods()
  const [errors, setErrors] = useState<Errors>({})
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (me.data) {
      setEmail(me.data.email)
      setUsername(me.data.username)
    }
  }, [me.data])

  // 密碼重設信會寄到這個信箱，所以換信箱前要確認是本人。只用 LINE／Google 登入的人沒有密碼可以輸入。
  const needsPassword =
    me.data !== undefined && email.trim() !== "" && email.trim() !== me.data.email && methods.data?.has_password !== false

  const show = (next: Errors) => {
    setErrors(next)
    focusFirstInvalid(FIELD_IDS, {
      "profile-email": next.email, "profile-password": next.password, "profile-username": next.username,
    })
  }

  const submit = async () => {
    if (update.isPending) return
    setFormError(null)
    const local: Errors = {}
    if (!email.trim()) local.email = t("errors.field.missing")
    const name = username.trim()
    if (!name) local.username = t("errors.field.missing")
    else if (name.length < 3) local.username = t("errors.field.tooShort", { min: 3 })
    if (needsPassword && !password) local.password = t("errors.field.missing")
    if (local.email || local.username || local.password) return show(local)
    try {
      await update.mutateAsync({
        email: email.trim(), username: name, ...(needsPassword ? { current_password: password } : {}),
      })
      setErrors({})
      setPassword("")
      toast.success(t("settings.profile.saved"))
    } catch (error) {
      const { fields, form } = toFormErrors(error, {
        fields: ["email", "username", "password"],
        aliases: { current_password: "password" },
        codes: {
          "email already taken": "email",
          "username already taken": "username",
          "current_password incorrect": "password",
        },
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
          {needsPassword ? (
            <PasswordField
              id="profile-password"
              label={t("settings.password.current")}
              autoComplete="current-password"
              maxLength={128}
              value={password}
              error={errors.password}
              hint={t("settings.profile.passwordHint")}
              onChange={(event) => {
                setPassword(event.target.value)
                setErrors((current) => ({ ...current, password: undefined }))
              }}
            />
          ) : null}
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
