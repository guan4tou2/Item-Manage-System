"use client"

import { postAuthDestination } from "@/lib/auth/household-invite"
import { useEffect, useState } from "react"
import type { Route } from "next"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"

import { parseApiError } from "@/lib/api/errors"
import { clearSignedOut, readReturnPath } from "@/lib/auth/return-path"
import { SIGNUP_INVITE_KEY } from "@/lib/auth/signup-invite"
import { useLogin } from "@/lib/auth/use-auth"

import { useAuthFormErrors, useFieldChecks } from "./form-errors"
import {
  FormAlert,
  PasswordField,
  SubmitButton,
  TEXT_LINK,
  UsernameField,
  useFormFeedback,
} from "./form-fields"
import { OAuthButtons } from "./oauth-buttons"
import { useAuthOptionsState } from "./use-auth-options"

/** 外部登入失敗時後端導回 `/login?oauth_error=<code>`；只認這些固定代碼。 */
const OAUTH_ERRORS = [
  "cancelled",
  "invalid_state",
  "provider_error",
  "not_linked",
  "invite_invalid",
  "account_inactive",
  "throttled",
] as const
type OAuthErrorCode = (typeof OAUTH_ERRORS)[number] | "unknown"

const FIELDS = ["username", "password"] as const
const IDS = { username: "username", password: "password" } as const

export function LoginForm() {
  const t = useTranslations()
  const router = useRouter()
  const login = useLogin()
  const { status, options } = useAuthOptionsState()
  const checks = useFieldChecks()
  const toFormErrors = useAuthFormErrors()
  const feedback = useFormFeedback({
    order: FIELDS,
    ids: IDS,
    labels: { username: t("login.username"), password: t("login.password") },
  })
  const [oauthError, setOauthError] = useState<OAuthErrorCode | null>(null)
  const [hasInvite, setHasInvite] = useState(false)
  // 工作階段結束前所在的頁面（?next=）；只接受站內相對路徑
  const [returnTo, setReturnTo] = useState<string | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const next = readReturnPath()
    clearSignedOut()
    setReturnTo(next)
    const code = params.get("oauth_error")
    if (code !== null) {
      setOauthError(
        (OAUTH_ERRORS as readonly string[]).includes(code) ? (code as OAuthErrorCode) : "unknown",
      )
      // 代碼讀完就從網址列移除，重新整理時不再顯示舊的錯誤。
      window.history.replaceState(
        null,
        "",
        next ? `${window.location.pathname}?next=${encodeURIComponent(next)}` : window.location.pathname,
      )
    }
    // 從邀請連結進來、又回到登入頁的人：保留回到註冊頁的入口。
    try {
      setHasInvite(sessionStorage.getItem(SIGNUP_INVITE_KEY) !== null)
    } catch {
      // 讀不到 sessionStorage 時當作沒有邀請
    }
  }, [])

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (login.isPending) return
    setOauthError(null)
    // Uncontrolled＋FormData：避免 hydration 完成時 React 以受控 state（空字串）
    // 覆寫使用者（或自動填入／e2e）已輸入的值，造成必須送出的欄位被清空。
    const formData = new FormData(event.currentTarget)
    const username = String(formData.get("username") ?? "").trim()
    const password = String(formData.get("password") ?? "")
    const fields = {
      username: checks.required(username),
      password: checks.required(password),
    }
    if (fields.username || fields.password) {
      feedback.show({ fields })
      return
    }
    feedback.clear()
    try {
      await login.mutateAsync({ username, password })
      // 待加入的家庭邀請優先；否則回到原本的頁面
      const destination = postAuthDestination()
      router.push(destination === "/join" ? destination : ((returnTo ?? destination) as Route))
    } catch (err) {
      const parsed = parseApiError(err)
      if (parsed.status === 401) {
        // 不分辨是使用者名稱不存在還是密碼錯：兩種情況同一句話。
        feedback.show({ form: t("login.error"), focus: "password" })
      } else if (parsed.kind === "rateLimited") {
        // 登入被暫停（RO-26）：說清楚要等多久，以及這段時間內正確的密碼也不會成功。
        // 鎖定與帳號是否存在無關，這句話不透露帳號存在與否。
        const seconds = parsed.retryAfterSeconds
        feedback.show({
          form:
            !seconds || seconds <= 0
              ? t("login.paused")
              : seconds < 60
                ? t("login.pausedSeconds", { seconds })
                : t("login.pausedMinutes", { minutes: Math.ceil(seconds / 60) }),
        })
      } else {
        feedback.show({ form: toFormErrors(err, { fields: [] }).form[0] ?? t("login.error") })
      }
    }
  }

  // 邀請制且資料庫還沒有帳號：第一個帳號不需要邀請。
  const firstAccount = options?.registration_mode === "invite" && !options.invite_required
  const inviteOnly = options?.invite_required === true && !hasInvite

  return (
    <form method="post" noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t("login.title")}</h1>
      {firstAccount ? (
        <p className="text-sm">
          {t("login.noAccounts")}{" "}
          <Link href="/signup" className="text-primary underline underline-offset-4">
            {t("login.createFirstAccount")}
          </Link>
        </p>
      ) : null}
      {oauthError ? <FormAlert>{t(`oauth.errors.${oauthError}`)}</FormAlert> : null}
      {feedback.summary}
      <UsernameField
        id={IDS.username}
        name="username"
        label={t("login.username")}
        autoComplete="username"
        error={feedback.fields.username}
        onChange={() => feedback.clearField("username")}
      />
      <PasswordField
        id={IDS.password}
        name="password"
        label={t("login.password")}
        autoComplete="current-password"
        error={feedback.fields.password}
        onChange={() => feedback.clearField("password")}
      />
      {feedback.form ? <FormAlert>{feedback.form}</FormAlert> : null}
      <SubmitButton pending={login.isPending}>{t("login.submit")}</SubmitButton>
      <div>
        <Link href="/forgot-password" className={TEXT_LINK}>
          {t("passwordRecovery.requestTitle")}
        </Link>
      </div>
      <OAuthButtons providers={options?.providers ?? []} intent="login" next={returnTo ?? undefined} />
      {status === "loading" || firstAccount ? null : inviteOnly ? (
        <p className="text-sm text-muted-foreground">{t("login.inviteOnly")}</p>
      ) : (
        <div>
          <Link href="/signup" className={TEXT_LINK}>
            {t("signup.title")}
          </Link>
        </div>
      )}
    </form>
  )
}
