"use client"
import { useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"

import { QueryBlock } from "@/components/common/block-state"
import { ConfirmAction } from "@/components/settings/confirm-action"
import { PasswordField, focusFirstInvalid } from "@/components/settings/form-field"
import { Button } from "@/components/ui/button"
import { getApiErrorDetail } from "@/lib/api/client"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { formatDateTime } from "@/lib/format/date"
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
  const fieldError = useTranslations("errors.field")
  const describe = useApiErrorMessage()
  const setPassword = useSetInitialPassword()
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const [errors, setErrors] = useState<{ next?: string; confirm?: string }>({})

  const submit = async () => {
    if (setPassword.isPending) return
    const local = {
      next: !next ? fieldError("missing") : next.length < 8 ? fieldError("tooShort", { min: 8 }) : undefined,
      confirm: !confirm ? fieldError("missing") : confirm !== next ? t("mismatch") : undefined,
    }
    setErrors(local)
    if (local.next || local.confirm) {
      return focusFirstInvalid(["initial-password", "initial-password-confirm"], {
        "initial-password": local.next,
        "initial-password-confirm": local.confirm,
      })
    }
    try {
      await setPassword.mutateAsync(next)
      toast.success(t("passwordSaved"), { description: t("passwordSavedOtherDevices") })
      setNext("")
      setConfirm("")
    } catch (error) {
      toast.error(describe(error, t("passwordFailed")))
    }
  }

  return (
    <form method="post"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      className="mt-3 max-w-md space-y-4"
    >
      <p className="text-sm text-muted-foreground">{t("setPasswordIntro")}</p>
      <PasswordField
        id="initial-password"
        label={t("newPassword")}
        autoComplete="new-password"
        maxLength={128}
        value={next}
        error={errors.next}
        hint={t("passwordHint")}
        onChange={(event) => {
          setNext(event.target.value)
          setErrors((value) => ({ ...value, next: undefined }))
        }}
      />
      <PasswordField
        id="initial-password-confirm"
        label={t("confirmPassword")}
        autoComplete="new-password"
        maxLength={128}
        value={confirm}
        error={errors.confirm}
        onChange={(event) => {
          setConfirm(event.target.value)
          setErrors((value) => ({ ...value, confirm: undefined }))
        }}
      />
      <Button type="submit" disabled={setPassword.isPending} aria-busy={setPassword.isPending}>
        {t("savePassword")}
      </Button>
    </form>
  )
}

export function LinkedAccountsPanel() {
  const t = useTranslations("oauth.settings")
  const errors = useTranslations("oauth.errors")
  const names = useTranslations("oauth.providers")
  const locale = useLocale()
  const token = useAccessToken()
  const methods = useLoginMethods()
  const unlink = useUnlinkIdentity()
  const [linking, setLinking] = useState<OAuthProvider | null>(null)
  const [asking, setAsking] = useState<OAuthProvider | null>(null)
  const [password, setPassword] = useState("")
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const fieldError = useTranslations("errors.field")
  const passwordLabel = useTranslations("settings.password")
  const describe = useApiErrorMessage()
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

  if (methods.data === undefined) {
    return <QueryBlock query={methods} loadingRows={3} errorMessage={t("loadError")}>{() => null}</QueryBlock>
  }

  const { has_password: hasPassword, identities, providers } = methods.data
  const usableIdentities = identities.filter((row) => providers.includes(row.provider))

  const beginLink = async (provider: OAuthProvider) => {
    if (linking) return
    setNotice(null)
    // 連結之後就多一種登入方式，改密碼也不會失效：先確認是本人。
    if (hasPassword && asking !== provider) {
      setAsking(provider)
      setPassword("")
      setPasswordError(null)
      requestAnimationFrame(() => document.getElementById("link-password")?.focus())
      return
    }
    if (hasPassword && !password) {
      setPasswordError(fieldError("missing"))
      return focusFirstInvalid(["link-password"], { "link-password": "error" })
    }
    setLinking(provider)
    try {
      leaveTo(await startLink(provider, token, password))
    } catch (err) {
      setLinking(null)
      if (getApiErrorDetail(err) === "current_password incorrect") {
        setPasswordError(describe(err))
        return focusFirstInvalid(["link-password"], { "link-password": "error" })
      }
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
    <div className="max-w-measure space-y-4">
      {notice ? (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          className={notice.kind === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
        >
          {notice.text}
        </p>
      ) : null}
      <ul role="list" className="divide-y border-y">
        <li className="py-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <span className="font-medium">{t("password")}</span>
              <span className="text-muted-foreground">{hasPassword ? t("passwordSet") : t("passwordUnset")}</span>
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
            <li key={provider} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-medium">{name}</span>
                  <span className="text-muted-foreground">
                    {identity ? t("linked") : t("notLinked")}
                    {enabled ? null : t("unavailable")}
                  </span>
                </div>
                {identity ? (
                  <p className="text-muted-foreground [overflow-wrap:anywhere]">
                    {[
                      identity.display_name ?? identity.email,
                      identity.last_login_at
                        ? t("lastLogin", { date: formatDateTime(identity.last_login_at, locale) })
                        : t("neverLogin"),
                    ]
                      .filter(Boolean)
                      .join(t("separator"))}
                  </p>
                ) : null}
                {isLast ? <p className="text-muted-foreground">{t("lastMethod")}</p> : null}
              </div>
              {identity ? (
                <ConfirmAction
                  trigger={
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={t("unlinkProvider", { provider: name })}
                      disabled={isLast || unlink.isPending}
                    >
                      {t("unlink")}
                    </Button>
                  }
                  title={t("unlinkTitle", { provider: name })}
                  body={t("unlinkBody", { provider: name })}
                  confirmLabel={t("confirmUnlink")}
                  cancelLabel={t("cancel")}
                  onConfirm={() => void confirmUnlink(provider)}
                />
              ) : asking === provider ? (
                <form
                  method="post"
                  noValidate
                  className="w-full max-w-md space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void beginLink(provider)
                  }}
                >
                  <PasswordField
                    id="link-password"
                    label={passwordLabel("current")}
                    autoComplete="current-password"
                    maxLength={128}
                    value={password}
                    error={passwordError}
                    hint={t("linkPasswordHint")}
                    onChange={(event) => {
                      setPassword(event.target.value)
                      setPasswordError(null)
                    }}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" size="sm" disabled={linking !== null} aria-busy={linking === provider}>
                      {t("continueTo", { provider: name })}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(null)}>
                      {t("cancel")}
                    </Button>
                  </div>
                </form>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={t("linkProvider", { provider: name })}
                  aria-busy={linking === provider}
                  disabled={linking !== null}
                  onClick={() => void beginLink(provider)}
                >
                  {t("link")}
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
