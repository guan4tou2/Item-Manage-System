"use client"

import { postAuthDestination } from "@/lib/auth/household-invite"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useEffect, useState, type FormEvent } from "react"

import { BlockLoading } from "@/components/common/block-state"
import { apiFetch } from "@/lib/api/client"
import { parseApiError } from "@/lib/api/errors"
import { getPendingOAuth, type OAuthPending } from "@/lib/api/oauth"
import { useAuthStore } from "@/lib/auth/auth-store"
import { clearSignupInvite } from "@/lib/auth/signup-invite"

import { useAuthFormErrors, useFieldChecks } from "./form-errors"
import {
  Field,
  FormAlert,
  SubmitButton,
  TEXT_LINK,
  UsernameField,
  useFormFeedback,
} from "./form-fields"

/** 這幾種失敗重填表單也沒有用：整頁換成說明，只留回登入頁的連結。 */
type Dead = "inviteInvalid" | "identityInUse" | "expired"

type User = Parameters<ReturnType<typeof useAuthStore.getState>["setAuth"]>[1]
type Load = { status: "loading" } | { status: "missing" } | { status: "ready"; pending: OAuthPending }

const FIELDS = ["username", "email"] as const
const IDS = { username: "username", email: "email" } as const

/** 以 LINE／Google 身分建立帳號前的最後一步：補上 IMS 的使用者名稱與電子郵件。 */
export function OAuthCompleteForm() {
  const t = useTranslations("oauth.complete")
  const providers = useTranslations("oauth.providers")
  const router = useRouter()
  const setAuth = useAuthStore((s) => s.setAuth)
  const checks = useFieldChecks()
  const toFormErrors = useAuthFormErrors()
  const feedback = useFormFeedback({
    order: FIELDS,
    ids: IDS,
    labels: { username: t("username"), email: t("email") },
  })
  const [load, setLoad] = useState<Load>({ status: "loading" })
  const [dead, setDead] = useState<Dead | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    let active = true
    getPendingOAuth()
      .then((pending) => {
        if (active) setLoad({ status: "ready", pending })
      })
      .catch(() => {
        if (active) setLoad({ status: "missing" })
      })
    return () => {
      active = false
    }
  }, [])

  const title = <h1 className="text-2xl font-semibold">{t("title")}</h1>
  const backToLogin = (
    <div>
      <Link href="/login" className={TEXT_LINK}>
        {t("backToLogin")}
      </Link>
    </div>
  )

  if (load.status === "loading") {
    return (
      <div className="flex flex-col gap-4">
        {title}
        <BlockLoading rows={2} />
      </div>
    )
  }

  if (load.status === "missing" || dead) {
    return (
      <div className="flex flex-col gap-4">
        {title}
        <FormAlert>{t(dead ?? "expired")}</FormAlert>
        {backToLogin}
      </div>
    )
  }

  const { pending } = load
  const provider = providers(pending.provider)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    const formData = new FormData(event.currentTarget)
    const username = String(formData.get("username") ?? "").trim()
    const email = String(formData.get("email") ?? "").trim()
    const fields = { username: checks.length(username, 3, 64), email: checks.email(email) }
    if (fields.username || fields.email) {
      feedback.show({ fields })
      return
    }
    feedback.clear()
    setSubmitting(true)
    try {
      const res = await apiFetch("/auth/oauth/complete", {
        method: "POST",
        body: JSON.stringify({ email, username }),
      })
      const data = (await res.json()) as { access_token: string; user: User }
      setAuth(data.access_token, data.user)
      clearSignupInvite()
      router.replace(postAuthDestination())
    } catch (err) {
      setSubmitting(false)
      const { status, code } = parseApiError(err)
      if (status === 409 && code === "identity_in_use") setDead("identityInUse")
      else if (status === 403) setDead("inviteInvalid")
      else if (status === 401 || status === 404) setDead("expired")
      else {
        const result = toFormErrors(err, {
          fields: FIELDS,
          codes: { "email already registered": "email", "username already taken": "username" },
          fallback: t("error"),
        })
        feedback.show({ fields: result.fields, form: result.form[0] ?? null })
      }
    }
  }

  return (
    <form method="post" noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      {title}
      <p className="text-sm">
        {pending.display_name
          ? t("introNamed", { provider, name: pending.display_name })
          : t("intro", { provider })}
      </p>
      {feedback.summary}
      <UsernameField
        id={IDS.username}
        name="username"
        label={t("username")}
        hint={t("usernameHint")}
        autoComplete="username"
        error={feedback.fields.username}
        onChange={() => feedback.clearField("username")}
      />
      <Field
        id={IDS.email}
        name="email"
        type="email"
        label={t("email")}
        autoComplete="email"
        inputMode="email"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        defaultValue={pending.suggested_email ?? ""}
        error={feedback.fields.email}
        onChange={() => feedback.clearField("email")}
      />
      {feedback.form ? <FormAlert>{feedback.form}</FormAlert> : null}
      <SubmitButton pending={submitting}>{t("submit")}</SubmitButton>
      <p className="max-w-measure text-sm text-muted-foreground">{t("noPassword", { provider })}</p>
      <p className="max-w-measure text-sm text-muted-foreground">
        {t("existingHint", { provider })}
      </p>
      {backToLogin}
    </form>
  )
}
