"use client"

import { postAuthDestination } from "@/lib/auth/household-invite"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useEffect, useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { apiFetch, getApiErrorDetail, isApiError } from "@/lib/api/client"
import { getPendingOAuth, type OAuthPending } from "@/lib/api/oauth"
import { useAuthStore } from "@/lib/auth/auth-store"
import { clearSignupInvite } from "@/lib/auth/signup-invite"

type FormError =
  | "emailTaken"
  | "usernameTaken"
  | "invalidForm"
  | "inviteInvalid"
  | "identityInUse"
  | "expired"
  | "throttled"
  | "error"

type User = Parameters<ReturnType<typeof useAuthStore.getState>["setAuth"]>[1]
type Load = { status: "loading" } | { status: "missing" } | { status: "ready"; pending: OAuthPending }

/** 以 LINE／Google 身分建立帳號前的最後一步：補上 IMS 的帳號名稱與電子郵件。 */
export function OAuthCompleteForm() {
  const t = useTranslations("oauth.complete")
  const providers = useTranslations("oauth.providers")
  const router = useRouter()
  const setAuth = useAuthStore((s) => s.setAuth)
  const [load, setLoad] = useState<Load>({ status: "loading" })
  const [error, setError] = useState<FormError | null>(null)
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

  if (load.status === "loading") {
    return <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>
  }

  const backToLogin = (
    <Link href="/login" className="flex min-h-11 items-center justify-center text-sm text-primary underline underline-offset-4">
      {t("backToLogin")}
    </Link>
  )

  if (load.status === "missing" || error === "expired" || error === "inviteInvalid" || error === "identityInUse") {
    return (
      <div className="mx-auto flex w-full max-w-sm flex-col gap-4">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p role="alert" className="text-sm text-destructive">
          {t(error === "inviteInvalid" || error === "identityInUse" ? error : "expired")}
        </p>
        {backToLogin}
      </div>
    )
  }

  const { pending } = load
  const provider = providers(pending.provider)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    setError(null)
    setSubmitting(true)
    const formData = new FormData(event.currentTarget)
    try {
      const res = await apiFetch("/auth/oauth/complete", {
        method: "POST",
        body: JSON.stringify({
          email: String(formData.get("email") ?? ""),
          username: String(formData.get("username") ?? ""),
        }),
      })
      const data = (await res.json()) as { access_token: string; user: User }
      setAuth(data.access_token, data.user)
      clearSignupInvite()
      router.replace(postAuthDestination())
    } catch (err) {
      setSubmitting(false)
      const detail = getApiErrorDetail(err)
      const status = isApiError(err) ? err.status : 0
      if (status === 409 && detail === "email already registered") setError("emailTaken")
      else if (status === 409 && detail === "username already taken") setError("usernameTaken")
      else if (status === 409 && detail === "identity_in_use") setError("identityInUse")
      else if (status === 403) setError("inviteInvalid")
      else if (status === 401 || status === 404) setError("expired")
      else if (status === 429) setError("throttled")
      else setError(status === 422 ? "invalidForm" : "error")
    }
  }

  return (
    <form method="post" onSubmit={onSubmit} className="mx-auto flex w-full max-w-sm flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p className="text-sm text-muted-foreground">
        {pending.display_name
          ? t("introNamed", { provider, name: pending.display_name })
          : t("intro", { provider })}
      </p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="username">{t("username")}</Label>
        <Input
          id="username"
          name="username"
          autoComplete="username"
          aria-invalid={error === "usernameTaken"}
          aria-describedby={error === "usernameTaken" ? "username-hint username-error" : "username-hint"}
          onChange={() => { if (error === "usernameTaken") setError(null) }}
          className="min-h-11"
          minLength={3}
          maxLength={64}
          required
        />
        <p id="username-hint" className="text-sm text-muted-foreground">{t("usernameHint")}</p>
        {error === "usernameTaken" ? (
          <p id="username-error" role="alert" className="text-sm text-destructive">{t(error)}</p>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">{t("email")}</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          defaultValue={pending.suggested_email ?? ""}
          aria-invalid={error === "emailTaken"}
          aria-describedby={error === "emailTaken" ? "email-hint email-error" : "email-hint"}
          onChange={() => { if (error === "emailTaken") setError(null) }}
          className="min-h-11"
          required
        />
        <p id="email-hint" className="text-sm text-muted-foreground">{t("emailHint")}</p>
        {error === "emailTaken" ? (
          <p id="email-error" role="alert" className="text-sm text-destructive">{t(error)}</p>
        ) : null}
      </div>
      {error === "invalidForm" || error === "error" || error === "throttled" ? (
        <p role="alert" className="text-sm text-destructive">{t(error)}</p>
      ) : null}
      <Button type="submit" className="min-h-11" disabled={submitting}>
        {submitting ? t("submitting") : t("submit")}
      </Button>
      <p className="text-sm text-muted-foreground">{t("noPassword", { provider })}</p>
      <p className="text-sm text-muted-foreground">{t("existingHint")}</p>
      {backToLogin}
    </form>
  )
}
