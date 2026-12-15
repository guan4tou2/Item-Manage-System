"use client"

import { useMutation } from "@tanstack/react-query"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useEffect, useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { apiFetch, isApiError } from "@/lib/api/client"
import { useAuthStore } from "@/lib/auth/auth-store"

export function ForgotPasswordForm() {
  const t = useTranslations("passwordRecovery")
  const request = useMutation({
    mutationFn: (email: string) => apiFetch("/auth/forgot-password", {
      method: "POST", body: JSON.stringify({ email }),
    }),
  })
  const unavailable = isApiError(request.error) && request.error.status === 503

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.isPending) return
    const data = new FormData(event.currentTarget)
    request.mutate(String(data.get("email") ?? "").trim())
  }

  return (
    <div className="w-full max-w-sm space-y-4">
      <h1 className="text-2xl font-semibold">{t("requestTitle")}</h1>
      {request.isSuccess ? (
        <p role="status" className="text-sm">{t("requested")}</p>
      ) : (
        <form method="post" onSubmit={onSubmit} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="recovery-email">{t("email")}</Label>
            <Input id="recovery-email" name="email" type="email" autoComplete="email" required />
          </div>
          {request.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {t(unavailable ? "unavailable" : "requestError")}
            </p>
          ) : null}
          <Button type="submit" disabled={request.isPending}>
            {t(request.isPending ? "sending" : "send")}
          </Button>
        </form>
      )}
      <Button asChild variant="link">
        <Link href="/login">{t("backToLogin")}</Link>
      </Button>
    </div>
  )
}

export function ResetPasswordForm() {
  const t = useTranslations("passwordRecovery")
  const [token, setToken] = useState<string | null>(null)
  const [mismatch, setMismatch] = useState(false)
  const reset = useMutation({
    mutationFn: (password: string) => apiFetch("/auth/reset-password", {
      method: "POST", body: JSON.stringify({ token, password }),
    }),
    onSuccess: () => {
      setToken(null)
      useAuthStore.getState().clear()
    },
  })
  const clearReset = reset.reset
  const invalid = token === "" || (isApiError(reset.error) && reset.error.status === 400)

  useEffect(() => {
    function readToken() {
      const fragment = window.location.hash
      const value = new URLSearchParams(fragment.slice(1)).get("token") ?? ""
      if (fragment) {
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search)
      }
      if (/^[A-Za-z0-9_-]{43}$/.test(value)) {
        clearReset()
        setToken(value)
      } else {
        setToken((current) => current ?? "")
      }
    }

    readToken()
    window.addEventListener("hashchange", readToken)
    return () => window.removeEventListener("hashchange", readToken)
  }, [clearReset])

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token || reset.isPending) return
    const data = new FormData(event.currentTarget)
    const password = String(data.get("password") ?? "")
    if (password !== data.get("confirm")) {
      setMismatch(true)
      return
    }
    reset.mutate(password)
  }

  return (
    <div className="w-full max-w-sm space-y-4">
      <h1 className="text-2xl font-semibold">{t("resetTitle")}</h1>
      {reset.isSuccess ? (
        <p role="status" className="text-sm">{t("resetSuccess")}</p>
      ) : invalid ? (
        <>
          <p role="alert" className="text-sm text-destructive">{t("invalidLink")}</p>
          <Button asChild variant="outline">
            <Link href="/forgot-password">{t("requestAgain")}</Link>
          </Button>
        </>
      ) : (
        <form method="post" onSubmit={onSubmit} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="reset-password">{t("password")}</Label>
            <Input
              id="reset-password" name="password" type="password" autoComplete="new-password"
              minLength={8} maxLength={128} required aria-describedby="reset-password-hint"
              onChange={() => setMismatch(false)}
            />
            <p id="reset-password-hint" className="text-sm text-muted-foreground">{t("passwordHint")}</p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="reset-confirm">{t("confirm")}</Label>
            <Input
              id="reset-confirm" name="confirm" type="password" autoComplete="new-password"
              minLength={8} maxLength={128} required aria-invalid={mismatch}
              aria-describedby={mismatch ? "reset-mismatch" : undefined}
              onChange={() => setMismatch(false)}
            />
            {mismatch ? (
              <p id="reset-mismatch" role="alert" className="text-sm text-destructive">{t("mismatch")}</p>
            ) : null}
          </div>
          {reset.isError ? <p role="alert" className="text-sm text-destructive">{t("resetError")}</p> : null}
          <Button type="submit" disabled={reset.isPending || !token}>
            {t(reset.isPending ? "saving" : "save")}
          </Button>
        </form>
      )}
      <Button asChild variant="link">
        <Link href="/login">{t("backToLogin")}</Link>
      </Button>
    </div>
  )
}
