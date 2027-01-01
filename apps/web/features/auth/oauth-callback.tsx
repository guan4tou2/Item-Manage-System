"use client"

import { postAuthDestination } from "@/lib/auth/household-invite"
import type { Route } from "next"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useEffect, useState } from "react"

import { BlockLoading } from "@/components/common/block-state"
import { API_BASE, apiFetch } from "@/lib/api/client"
import { useAuthStore } from "@/lib/auth/auth-store"
import { clearSignupInvite, safeNextPath } from "@/lib/auth/signup-invite"

import { FormAlert, TEXT_LINK } from "./form-fields"

type User = Parameters<ReturnType<typeof useAuthStore.getState>["setAuth"]>[1]

/**
 * 外部登入成功後的落地頁。後端只設了 httpOnly 的 refresh cookie（網址上沒有任何
 * token），這裡用它換 access token、讀使用者資料，再導到目的地。
 */
export function OAuthCallback() {
  const t = useTranslations("oauth.callback")
  const router = useRouter()
  const setAuth = useAuthStore((s) => s.setAuth)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    const next = safeNextPath(new URLSearchParams(window.location.search).get("next"))
    void (async () => {
      try {
        const refreshed = await fetch(`${API_BASE}/auth/refresh`, {
          method: "POST",
          credentials: "include",
        })
        if (!refreshed.ok) throw new Error("refresh failed")
        const { access_token: accessToken } = (await refreshed.json()) as { access_token: string }
        const me = await apiFetch("/users/me", { accessToken })
        const user = (await me.json()) as User
        if (!active) return
        setAuth(accessToken, user)
        clearSignupInvite()
        router.replace((next ?? postAuthDestination()) as Route)
      } catch {
        if (active) setFailed(true)
      }
    })()
    return () => {
      active = false
    }
  }, [router, setAuth])

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t(failed ? "failedTitle" : "title")}</h1>
      {failed ? (
        <>
          <FormAlert>{t("failed")}</FormAlert>
          <div>
            <Link href="/login" className={TEXT_LINK}>
              {t("backToLogin")}
            </Link>
          </div>
        </>
      ) : (
        <BlockLoading rows={1} label={t("working")} />
      )}
    </div>
  )
}
