"use client"
import { useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { getApiErrorDetail } from "@/lib/api/client"
import { OAUTH_PROVIDERS, startLink, type OAuthProvider } from "@/lib/api/oauth"
import { leaveTo } from "@/lib/auth/navigate"
import { useAccessToken } from "@/lib/auth/use-auth"
import {
  useLoginMethods,
  useSetInitialPassword,
  useUnlinkIdentity,
} from "@/lib/hooks/use-login-methods"

/** 連結流程結束後後端導回本頁時帶的固定錯誤代碼。 */
const LINK_ERRORS = [
  "cancelled",
  "invalid_state",
  "provider_error",
  "identity_in_use",
  "already_linked",
  "session_expired",
  "throttled",
] as const

function InitialPasswordForm() {
  const t = useTranslations("oauth.settings")
  const setPassword = useSetInitialPassword()
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const mismatch = next !== "" && confirm !== "" && next !== confirm

  const submit = async () => {
    if (mismatch || next.length < 8) return
    try {
      await setPassword.mutateAsync(next)
      toast.success(t("passwordSaved"), { description: t("passwordSavedOtherDevices") })
      setNext("")
      setConfirm("")
    } catch {
      toast.error(t("passwordFailed"))
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      className="mt-3 max-w-md space-y-4"
    >
      <p className="text-sm text-muted-foreground">{t("setPasswordIntro")}</p>
      <div className="space-y-1">
        <Label htmlFor="initial-password">{t("newPassword")}</Label>
        <Input
          id="initial-password"
          type="password"
          autoComplete="new-password"
          aria-describedby="initial-password-hint"
          value={next}
          onChange={(event) => setNext(event.target.value)}
        />
        <p id="initial-password-hint" className="text-sm text-muted-foreground">
          {t("passwordHint")}
        </p>
      </div>
      <div className="space-y-1">
        <Label htmlFor="initial-password-confirm">{t("confirmPassword")}</Label>
        <Input
          id="initial-password-confirm"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
        />
        {mismatch ? <p className="text-sm text-destructive">{t("mismatch")}</p> : null}
      </div>
      <Button type="submit" disabled={setPassword.isPending || mismatch || next.length < 8}>
        {t("savePassword")}
      </Button>
    </form>
  )
}

export function LinkedAccountsPanel() {
  const t = useTranslations("oauth.settings")
  const errors = useTranslations("oauth.errors")
  const names = useTranslations("oauth.providers")
  const token = useAccessToken()
  const methods = useLoginMethods()
  const unlink = useUnlinkIdentity()
  const [linking, setLinking] = useState<OAuthProvider | null>(null)
  const [notice, setNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null)

  useEffect(() => {
    // 連結流程結束後後端導回 `?linked=<provider>` 或 `?oauth_error=<code>`。
    const params = new URLSearchParams(window.location.search)
    const linked = params.get("linked")
    const code = params.get("oauth_error")
    if (linked === null && code === null) return
    if (linked !== null && (OAUTH_PROVIDERS as readonly string[]).includes(linked)) {
      setNotice({ kind: "success", text: t("linkedToast", { provider: names(linked as OAuthProvider) }) })
    } else if (code !== null) {
      const known = (LINK_ERRORS as readonly string[]).includes(code)
      setNotice({ kind: "error", text: errors(known ? (code as (typeof LINK_ERRORS)[number]) : "unknown") })
    }
    window.history.replaceState(null, "", window.location.pathname)
  }, [t, errors, names])

  if (methods.isLoading) {
    return (
      <div
        aria-busy="true"
        aria-label={t("loading")}
        className="h-40 animate-pulse rounded-lg border bg-muted/40"
      />
    )
  }
  if (methods.isError || !methods.data) {
    return (
      <div className="space-y-2 rounded-sm border border-dashed p-4">
        <p className="text-sm text-muted-foreground">{t("loadError")}</p>
        <Button size="sm" variant="outline" onClick={() => methods.refetch()}>
          {t("retry")}
        </Button>
      </div>
    )
  }

  const { has_password: hasPassword, identities, providers } = methods.data
  const usableIdentities = identities.filter((row) => providers.includes(row.provider))

  const beginLink = async (provider: OAuthProvider) => {
    if (linking) return
    setLinking(provider)
    setNotice(null)
    try {
      leaveTo(await startLink(provider, token))
    } catch (err) {
      setLinking(null)
      const already = getApiErrorDetail(err) === "already_linked"
      setNotice({ kind: "error", text: already ? errors("already_linked") : t("linkFailed") })
    }
  }

  const confirmUnlink = async (provider: OAuthProvider) => {
    setNotice(null)
    try {
      await unlink.mutateAsync(provider)
      toast.success(t("unlinkedToast", { provider: names(provider) }))
    } catch (err) {
      const last = getApiErrorDetail(err) === "last_login_method"
      setNotice({ kind: "error", text: last ? t("lastMethod") : t("unlinkFailed") })
    }
  }

  // 只列出站台啟用的供應商，加上使用者已經連結（即使後來被停用）的。
  const rows = OAUTH_PROVIDERS.filter(
    (provider) => providers.includes(provider) || identities.some((row) => row.provider === provider),
  )

  return (
    <div className="max-w-2xl space-y-4">
      {notice ? (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          className={notice.kind === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
        >
          {notice.text}
        </p>
      ) : null}
      <ul className="divide-y rounded-lg border bg-card">
        <li className="p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{t("password")}</span>
              <Badge variant={hasPassword ? "default" : "secondary"}>
                {hasPassword ? t("passwordSet") : t("passwordUnset")}
              </Badge>
            </div>
            {hasPassword ? (
              <Button asChild size="sm" variant="outline">
                <Link href="/settings/password">{t("changePassword")}</Link>
              </Button>
            ) : null}
          </div>
          {hasPassword ? null : <InitialPasswordForm />}
        </li>
        {rows.map((provider) => {
          const identity = identities.find((row) => row.provider === provider)
          const enabled = providers.includes(provider)
          const name = names(provider)
          // 前端先擋一次，後端仍會拒絕移除最後一個可用的登入方式。
          const isLast =
            identity !== undefined &&
            !hasPassword &&
            usableIdentities.filter((row) => row.provider !== provider).length === 0
          return (
            <li key={provider} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{name}</span>
                  <Badge variant={identity ? "default" : "secondary"}>
                    {identity ? t("linked") : t("notLinked")}
                  </Badge>
                  {enabled ? null : <Badge variant="outline">{t("unavailable")}</Badge>}
                </div>
                {identity ? (
                  <p className="text-muted-foreground [overflow-wrap:anywhere]">
                    {[
                      identity.display_name ?? identity.email,
                      identity.last_login_at
                        ? t("lastLogin", { date: new Date(identity.last_login_at).toLocaleString() })
                        : t("neverLogin"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ) : null}
                {isLast ? <p className="text-muted-foreground">{t("lastMethod")}</p> : null}
              </div>
              {identity ? (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button size="sm" variant="outline" disabled={isLast || unlink.isPending}>
                      {t("unlink")}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>{t("unlinkTitle", { provider: name })}</AlertDialogTitle>
                      <AlertDialogDescription>{t("unlinkBody", { provider: name })}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                      <AlertDialogAction
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        onClick={() => void confirmUnlink(provider)}
                      >
                        {t("confirmUnlink")}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              ) : (
                <Button size="sm" variant="outline" disabled={linking !== null} onClick={() => void beginLink(provider)}>
                  {linking === provider ? t("linking", { provider: name }) : t("link")}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">{t("noProviders")}</p> : null}
    </div>
  )
}
