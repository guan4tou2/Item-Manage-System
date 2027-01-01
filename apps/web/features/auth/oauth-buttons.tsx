"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { getApiErrorDetail, isApiError } from "@/lib/api/client"
import { startOAuth, type OAuthProvider } from "@/lib/api/oauth"
import { leaveTo } from "@/lib/auth/navigate"

/**
 * 外部登入按鈕。先向後端取得授權網址（邀請 token 走 POST body），
 * 再以頂層導覽前往供應商——不是會被 CSP `form-action 'self'` 擋下的表單送出。
 */
export function OAuthButtons({
  providers,
  intent,
  inviteToken,
  next,
}: {
  providers: readonly OAuthProvider[]
  intent: "login" | "signup"
  inviteToken?: string | null
  next?: string
}) {
  const t = useTranslations("oauth")
  const [pending, setPending] = useState<OAuthProvider | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (providers.length === 0) return null

  async function begin(provider: OAuthProvider) {
    if (pending) return
    setPending(provider)
    setError(null)
    try {
      const url = await startOAuth(provider, {
        ...(inviteToken ? { invite_token: inviteToken } : {}),
        ...(next ? { next } : {}),
      })
      leaveTo(url)
    } catch (err) {
      setPending(null)
      if (isApiError(err) && err.status === 429) setError(t("errors.throttled"))
      else if (getApiErrorDetail(err) === "invite_invalid") setError(t("errors.invite_invalid"))
      else setError(t("startFailed", { provider: t(`providers.${provider}`) }))
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3 text-sm text-muted-foreground" aria-hidden>
        <span className="h-px flex-1 bg-border" />
        {t("or")}
        <span className="h-px flex-1 bg-border" />
      </div>
      {providers.map((provider) => {
        const name = t(`providers.${provider}`)
        return (
          <Button
            key={provider}
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={pending !== null}
            onClick={() => begin(provider)}
          >
            {pending === provider
              ? t("starting", { provider: name })
              : t(intent === "signup" ? "signupWith" : "continueWith", { provider: name })}
          </Button>
        )
      })}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
