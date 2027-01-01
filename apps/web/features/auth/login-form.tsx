"use client"

import { postAuthDestination } from "@/lib/auth/household-invite"
import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { isApiError } from "@/lib/api/client"
import { useLogin } from "@/lib/auth/use-auth"

import { OAuthButtons } from "./oauth-buttons"
import { useAuthOptions } from "./use-auth-options"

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

export function LoginForm() {
  const t = useTranslations()
  const router = useRouter()
  const login = useLogin()
  const [error, setError] = useState<string | null>(null)
  const options = useAuthOptions()
  const [oauthError, setOauthError] = useState<OAuthErrorCode | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get("oauth_error")
    if (code === null) return
    setOauthError(
      (OAUTH_ERRORS as readonly string[]).includes(code) ? (code as OAuthErrorCode) : "unknown",
    )
    // 代碼讀完就從網址列移除，重新整理時不再顯示舊的錯誤。
    window.history.replaceState(null, "", window.location.pathname)
  }, [])

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setOauthError(null)
    // Uncontrolled＋FormData：避免 hydration 完成時 React 以受控 state（空字串）
    // 覆寫使用者（或自動填入／e2e）已輸入的值，造成必須送出的欄位被清空。
    const formData = new FormData(event.currentTarget)
    const username = String(formData.get("username") ?? "")
    const password = String(formData.get("password") ?? "")
    try {
      await login.mutateAsync({ username, password })
      router.push(postAuthDestination())
    } catch (err) {
      setError(
        isApiError(err) && err.status === 429
          ? t("login.tooManyAttempts")
          : t("login.error"),
      )
    }
  }

  return (
    <form onSubmit={onSubmit} className="mx-auto flex w-full max-w-sm flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("login.title")}</h1>
      {oauthError && (
        <p role="alert" className="text-sm text-destructive">
          {t(`oauth.errors.${oauthError}`)}
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="username">{t("login.username")}</Label>
        <Input id="username" name="username" autoComplete="username" required />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="password">{t("login.password")}</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={login.isPending}>
        {login.isPending ? t("login.submitting") : t("login.submit")}
      </Button>
      <OAuthButtons providers={options?.providers ?? []} intent="login" />
      <div className="flex flex-wrap justify-center gap-x-4">
        <Button asChild variant="link">
          <Link href="/signup">{t("signup.title")}</Link>
        </Button>
        <Button asChild variant="link">
          <Link href="/forgot-password">{t("passwordRecovery.requestTitle")}</Link>
        </Button>
      </div>
      <p className="text-center text-sm text-muted-foreground">
        <Link href="/" className="hover:text-foreground underline underline-offset-4">
          {t("login.backToHome")}
        </Link>
      </p>
    </form>
  )
}
