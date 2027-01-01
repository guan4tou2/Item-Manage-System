"use client"

import { postAuthDestination } from "@/lib/auth/household-invite"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useEffect, useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { getApiErrorDetail, isApiError } from "@/lib/api/client"
import { checkInvite } from "@/lib/api/oauth"
import { captureSignupInvite, clearSignupInvite } from "@/lib/auth/signup-invite"
import { useRegister } from "@/lib/auth/use-auth"

import { OAuthButtons } from "./oauth-buttons"
import { useAuthOptions } from "./use-auth-options"

type SignupError = "emailTaken" | "usernameTaken" | "invalidForm" | "error"

/** 邀請狀態：none 沒有邀請；checking 確認中；其餘為確認結果。 */
type InviteState =
  | { status: "none" | "checking" | "invalid" | "failed" | "throttled" }
  | { status: "valid"; token: string; groupName: string | null }

export function SignupForm() {
  const t = useTranslations("signup")
  const router = useRouter()
  const register = useRegister()
  const [error, setError] = useState<SignupError | null>(null)
  const inviteText = useTranslations("invites.signup")
  const options = useAuthOptions()
  const [invite, setInvite] = useState<InviteState>({ status: "none" })

  useEffect(() => {
    // 邀請連結是 `/signup#invite=<token>`：片段不會送到伺服器。
    const token = captureSignupInvite()
    if (!token) return
    let active = true
    setInvite({ status: "checking" })
    checkInvite(token)
      .then((result) => {
        if (!active) return
        if (result.valid) {
          setInvite({ status: "valid", token, groupName: result.group_name })
        } else {
          clearSignupInvite()
          setInvite({ status: "invalid" })
        }
      })
      .catch((err) => {
        if (active) setInvite({ status: isApiError(err) && err.status === 429 ? "throttled" : "failed" })
      })
    return () => {
      active = false
    }
  }, [])

  const inviteToken = invite.status === "valid" ? invite.token : null
  // 需要邀請卻沒有可用的邀請：不顯示表單，只說明怎麼取得邀請。
  const blocked = options?.invite_required === true && inviteToken === null
  const bootstrap =
    options?.registration_mode === "invite" && !options.invite_required && inviteToken === null

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (register.isPending) return
    setError(null)
    const formData = new FormData(event.currentTarget)

    try {
      await register.mutateAsync({
        email: String(formData.get("email") ?? ""),
        username: String(formData.get("username") ?? ""),
        password: String(formData.get("password") ?? ""),
        ...(inviteToken ? { invite_token: inviteToken } : {}),
      })
      clearSignupInvite()
      router.replace(postAuthDestination())
    } catch (err) {
      const detail = getApiErrorDetail(err)
      if (isApiError(err) && err.status === 409 && detail === "email already registered") {
        setError("emailTaken")
      } else if (isApiError(err) && err.status === 409 && detail === "username already taken") {
        setError("usernameTaken")
      } else if (isApiError(err) && err.status === 403 && detail?.startsWith("invite_")) {
        // 送出前邀請才失效（被撤銷、用完或過期）
        clearSignupInvite()
        setInvite({ status: "invalid" })
      } else if (isApiError(err) && err.status === 429) {
        setInvite({ status: "throttled" })
      } else {
        setError(isApiError(err) && err.status === 422 ? "invalidForm" : "error")
      }
    }
  }

  const inviteNotice =
    invite.status === "checking" ? (
      <p role="status" className="text-sm text-muted-foreground">{inviteText("checking")}</p>
    ) : invite.status === "valid" ? (
      <p role="status" className="text-sm text-muted-foreground">
        {invite.groupName
          ? inviteText("validGroup", { group: invite.groupName })
          : inviteText("valid")}
      </p>
    ) : invite.status === "invalid" || invite.status === "failed" || invite.status === "throttled" ? (
      <p role="alert" className="text-sm text-destructive">{inviteText(invite.status)}</p>
    ) : bootstrap ? (
      <p role="status" className="text-sm text-muted-foreground">{inviteText("bootstrap")}</p>
    ) : null

  if (blocked && invite.status !== "checking") {
    return (
      <div className="mx-auto flex w-full max-w-sm flex-col gap-4">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        {inviteNotice}
        {invite.status === "none" ? (
          <p className="text-sm text-muted-foreground">{inviteText("required")}</p>
        ) : null}
        <Link href="/login" className="flex min-h-11 items-center justify-center text-sm text-primary underline underline-offset-4">
          {t("backToLogin")}
        </Link>
      </div>
    )
  }

  return (
    <form method="post" onSubmit={onSubmit} className="mx-auto flex w-full max-w-sm flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      {inviteNotice}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">{t("email")}</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          aria-invalid={error === "emailTaken"}
          aria-describedby={error === "emailTaken" ? "email-error" : undefined}
          onChange={() => { if (error === "emailTaken") setError(null) }}
          className="min-h-11"
          required
        />
        {error === "emailTaken" ? (
          <p id="email-error" role="alert" className="text-sm text-destructive">{t(error)}</p>
        ) : null}
      </div>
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
        <Label htmlFor="password">{t("password")}</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          aria-describedby="password-hint"
          className="min-h-11"
          minLength={8}
          maxLength={128}
          required
        />
        <p id="password-hint" className="text-sm text-muted-foreground">{t("passwordHint")}</p>
      </div>
      {error === "invalidForm" || error === "error" ? (
        <p role="alert" className="text-sm text-destructive">{t(error)}</p>
      ) : null}
      <Button type="submit" className="min-h-11" disabled={register.isPending}>
        {register.isPending ? t("submitting") : t("title")}
      </Button>
      <OAuthButtons
        providers={invite.status === "checking" ? [] : (options?.providers ?? [])}
        intent="signup"
        inviteToken={inviteToken}
      />
      <Link href="/login" className="flex min-h-11 items-center justify-center text-sm text-primary underline underline-offset-4">
        {t("backToLogin")}
      </Link>
    </form>
  )
}
