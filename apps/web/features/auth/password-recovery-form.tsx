"use client"

import { useMutation } from "@tanstack/react-query"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useEffect, useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { apiFetch } from "@/lib/api/client"
import { parseApiError } from "@/lib/api/errors"
import { useAuthStore } from "@/lib/auth/auth-store"

import { useAuthFormErrors, useFieldChecks } from "./form-errors"
import {
  Field,
  FormAlert,
  PasswordField,
  SubmitButton,
  TEXT_LINK,
  useFormFeedback,
} from "./form-fields"

const REQUEST_FIELDS = ["email"] as const
const REQUEST_IDS = { email: "recovery-email" } as const
const RESET_FIELDS = ["password", "confirm"] as const
const RESET_IDS = { password: "reset-password", confirm: "reset-confirm" } as const

function BackToLogin({ label }: { label: string }) {
  return (
    <div>
      <Link href="/login" className={TEXT_LINK}>
        {label}
      </Link>
    </div>
  )
}

export function ForgotPasswordForm() {
  const t = useTranslations("passwordRecovery")
  const checks = useFieldChecks()
  const toFormErrors = useAuthFormErrors()
  const feedback = useFormFeedback({
    order: REQUEST_FIELDS,
    ids: REQUEST_IDS,
    labels: { email: t("email") },
  })
  const request = useMutation({
    mutationFn: (email: string) =>
      apiFetch("/auth/forgot-password", { method: "POST", body: JSON.stringify({ email }) }),
  })

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.isPending) return
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim()
    const invalid = checks.email(email)
    if (invalid) {
      feedback.show({ fields: { email: invalid } })
      return
    }
    feedback.clear()
    try {
      await request.mutateAsync(email)
    } catch (err) {
      if (parseApiError(err).status === 503) {
        feedback.show({ form: t("unavailable") })
        return
      }
      const result = toFormErrors(err, { fields: REQUEST_FIELDS, fallback: t("requestError") })
      feedback.show({ fields: result.fields, form: result.form[0] ?? null })
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t("requestTitle")}</h1>
      {request.isSuccess ? (
        // 不論這個地址有沒有帳號都是同一句話，不透露帳號是否存在。
        <p role="status" className="text-sm">
          {t("requested")}
        </p>
      ) : (
        <form method="post" noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
          <Field
            id={REQUEST_IDS.email}
            name="email"
            type="email"
            label={t("email")}
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            error={feedback.fields.email}
            onChange={() => feedback.clearField("email")}
          />
          {feedback.form ? <FormAlert>{feedback.form}</FormAlert> : null}
          <SubmitButton pending={request.isPending}>{t("send")}</SubmitButton>
        </form>
      )}
      <BackToLogin label={t("backToLogin")} />
    </div>
  )
}

export function ResetPasswordForm() {
  const t = useTranslations("passwordRecovery")
  const checks = useFieldChecks()
  const toFormErrors = useAuthFormErrors()
  const feedback = useFormFeedback({
    order: RESET_FIELDS,
    ids: RESET_IDS,
    labels: { password: t("password"), confirm: t("confirm") },
  })
  const [token, setToken] = useState<string | null>(null)
  const reset = useMutation({
    mutationFn: (password: string) =>
      apiFetch("/auth/reset-password", { method: "POST", body: JSON.stringify({ token, password }) }),
    onSuccess: () => {
      setToken(null)
      useAuthStore.getState().clear()
    },
  })
  const clearReset = reset.reset
  const [expired, setExpired] = useState(false)
  const invalid = token === "" || expired

  useEffect(() => {
    function readToken() {
      const fragment = window.location.hash
      const value = new URLSearchParams(fragment.slice(1)).get("token") ?? ""
      if (fragment) {
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search)
      }
      if (/^[A-Za-z0-9_-]{43}$/.test(value)) {
        clearReset()
        setExpired(false)
        setToken(value)
      } else {
        setToken((current) => current ?? "")
      }
    }

    readToken()
    window.addEventListener("hashchange", readToken)
    return () => window.removeEventListener("hashchange", readToken)
  }, [clearReset])

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token || reset.isPending) return
    const data = new FormData(event.currentTarget)
    const password = String(data.get("password") ?? "")
    const confirm = String(data.get("confirm") ?? "")
    const fields = {
      password: checks.length(password, 8, 128),
      // 新密碼本身有問題時先修新密碼，不同時報「不一致」
      confirm: confirm === "" ? checks.required(confirm) : password !== confirm ? t("mismatch") : undefined,
    }
    if (fields.password || fields.confirm) {
      feedback.show({ fields })
      return
    }
    feedback.clear()
    try {
      await reset.mutateAsync(password)
    } catch (err) {
      // 400：連結無效、過期或已用過，重填也沒有用。
      if (parseApiError(err).status === 400) {
        setExpired(true)
        return
      }
      const result = toFormErrors(err, { fields: RESET_FIELDS, fallback: t("resetError") })
      feedback.show({ fields: result.fields, form: result.form[0] ?? null })
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t("resetTitle")}</h1>
      {reset.isSuccess ? (
        <p role="status" className="text-sm">
          {t("resetSuccess")}
        </p>
      ) : invalid ? (
        <>
          <FormAlert>{t("invalidLink")}</FormAlert>
          <Button asChild variant="outline">
            <Link href="/forgot-password">{t("requestAgain")}</Link>
          </Button>
        </>
      ) : (
        <form method="post" noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
          {feedback.summary}
          <PasswordField
            id={RESET_IDS.password}
            name="password"
            label={t("password")}
            hint={t("passwordHint")}
            autoComplete="new-password"
            error={feedback.fields.password}
            onChange={() => {
              feedback.clearField("password")
              feedback.clearField("confirm")
            }}
          />
          <PasswordField
            id={RESET_IDS.confirm}
            name="confirm"
            label={t("confirm")}
            autoComplete="new-password"
            error={feedback.fields.confirm}
            onChange={() => feedback.clearField("confirm")}
          />
          {feedback.form ? <FormAlert>{feedback.form}</FormAlert> : null}
          <SubmitButton pending={reset.isPending || !token}>{t("save")}</SubmitButton>
        </form>
      )}
      <BackToLogin label={t("backToLogin")} />
    </div>
  )
}
