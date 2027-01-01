"use client"

import { LoaderCircle } from "lucide-react"
import { useState } from "react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { parseApiError } from "@/lib/api/errors"
import { startOAuth, type OAuthProvider } from "@/lib/api/oauth"
import { leaveTo } from "@/lib/auth/navigate"

import { useThrottleMessage } from "./form-errors"
import { FormAlert } from "./form-fields"

/**
 * 外部登入按鈕：選用的登入方式，只在伺服器回報已啟用時出現，放在使用者名稱與密碼表單下方，
 * 樣式與其他次要按鈕相同（DESIGN.md §1）。沒有啟用任何一種時整塊不渲染。
 *
 * 先向後端取得授權網址（邀請 token 走 POST body），再以頂層導覽前往供應商，
 * 不是會被 CSP `form-action 'self'` 擋下的表單送出。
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
  const throttle = useThrottleMessage()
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
      const parsed = parseApiError(err)
      if (parsed.kind === "rateLimited") setError(throttle(parsed.retryAfterSeconds))
      else if (parsed.code === "invite_invalid") setError(t("errors.invite_invalid"))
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
      {providers.map((provider) => (
        <Button
          key={provider}
          type="button"
          variant="outline"
          disabled={pending !== null}
          aria-busy={pending === provider}
          onClick={() => begin(provider)}
        >
          {pending === provider ? <LoaderCircle aria-hidden className="animate-spin" /> : null}
          {t(intent === "signup" ? "signupWith" : "continueWith", {
            provider: t(`providers.${provider}`),
          })}
        </Button>
      ))}
      {error ? <FormAlert>{error}</FormAlert> : null}
    </div>
  )
}
