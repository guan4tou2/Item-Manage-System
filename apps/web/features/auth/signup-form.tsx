"use client"

import { postAuthDestination } from "@/lib/auth/household-invite"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react"

import { BlockError, BlockLoading } from "@/components/common/block-state"
import { parseApiError } from "@/lib/api/errors"
import { checkInvite } from "@/lib/api/oauth"
import { captureSignupInvite, clearSignupInvite } from "@/lib/auth/signup-invite"
import { useRegister } from "@/lib/auth/use-auth"

import { useAuthFormErrors, useFieldChecks, useThrottleMessage } from "./form-errors"
import {
  Field,
  FormAlert,
  PasswordField,
  SubmitButton,
  TEXT_LINK,
  UsernameField,
  useFormFeedback,
} from "./form-fields"
import { OAuthButtons } from "./oauth-buttons"
import { useAuthOptionsState } from "./use-auth-options"

/** 邀請狀態：none 沒有邀請；checking 確認中；其餘為確認結果。 */
type InviteState =
  | { status: "none" | "checking" | "invalid" }
  | { status: "failed"; token: string }
  | { status: "throttled"; retryAfterSeconds?: number }
  | { status: "valid"; token: string; groupName: string | null }

const FIELDS = ["email", "username", "password"] as const
const IDS = { email: "email", username: "username", password: "password" } as const

export function SignupForm() {
  const t = useTranslations("signup")
  const inviteText = useTranslations("invites.signup")
  const router = useRouter()
  const register = useRegister()
  const auth = useAuthOptionsState()
  const checks = useFieldChecks()
  const toFormErrors = useAuthFormErrors()
  const throttle = useThrottleMessage()
  const feedback = useFormFeedback({
    order: FIELDS,
    ids: IDS,
    labels: { email: t("email"), username: t("username"), password: t("password") },
  })
  const [invite, setInvite] = useState<InviteState>({ status: "none" })

  const verify = useCallback((token: string) => {
    setInvite({ status: "checking" })
    checkInvite(token)
      .then((result) => {
        if (result.valid) {
          setInvite({ status: "valid", token, groupName: result.group_name })
        } else {
          clearSignupInvite()
          setInvite({ status: "invalid" })
        }
      })
      .catch((err) => {
        const parsed = parseApiError(err)
        setInvite(
          parsed.kind === "rateLimited"
            ? { status: "throttled", retryAfterSeconds: parsed.retryAfterSeconds }
            : { status: "failed", token },
        )
      })
  }, [])

  useEffect(() => {
    // 邀請連結是 `/signup#invite=<token>`：片段不會送到伺服器。
    const token = captureSignupInvite()
    if (token) verify(token)
    // 已經開著註冊頁、再貼上邀請連結時只有片段改變，頁面不會重新載入。
    const onHashChange = () => {
      if (!window.location.hash.startsWith("#invite=")) return
      const next = captureSignupInvite()
      if (next) verify(next)
    }
    window.addEventListener("hashchange", onHashChange)
    return () => window.removeEventListener("hashchange", onHashChange)
  }, [verify])

  const options = auth.options
  const inviteToken = invite.status === "valid" ? invite.token : null
  // 邀請制且資料庫還沒有帳號：第一個帳號不需要邀請，建立後是管理員。
  const firstAccount =
    options?.registration_mode === "invite" && !options.invite_required && inviteToken === null

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (register.isPending) return
    const formData = new FormData(event.currentTarget)
    const email = String(formData.get("email") ?? "").trim()
    const username = String(formData.get("username") ?? "").trim()
    const password = String(formData.get("password") ?? "")
    const fields = {
      email: checks.email(email),
      username: checks.length(username, 3, 64),
      password: checks.length(password, 8, 128),
    }
    if (fields.email || fields.username || fields.password) {
      feedback.show({ fields })
      return
    }
    feedback.clear()

    try {
      await register.mutateAsync({
        email,
        username,
        password,
        ...(inviteToken ? { invite_token: inviteToken } : {}),
      })
      clearSignupInvite()
      router.replace(postAuthDestination())
    } catch (err) {
      const parsed = parseApiError(err)
      if (parsed.status === 403 && parsed.code?.startsWith("invite_")) {
        // 送出前邀請才失效（被撤銷、用完或過期）
        clearSignupInvite()
        setInvite({ status: "invalid" })
        return
      }
      const result = toFormErrors(err, {
        fields: FIELDS,
        codes: { "email already registered": "email", "username already taken": "username" },
        fallback: t("error"),
      })
      feedback.show({ fields: result.fields, form: result.form[0] ?? null })
    }
  }

  const title = <h1 className="text-2xl font-semibold">{t("title")}</h1>
  const backToLogin = (
    <div>
      <Link href="/login" className={TEXT_LINK}>
        {t("backToLogin")}
      </Link>
    </div>
  )
  const shell = (children: ReactNode) => (
    <div className="flex flex-col gap-4">
      {title}
      {children}
      {backToLogin}
    </div>
  )

  // 還不知道要不要邀請、或邀請還在確認：先不顯示表單，避免填到一半才被告知不能註冊。
  if (auth.status === "loading" || invite.status === "checking") {
    return shell(
      <BlockLoading
        rows={3}
        label={invite.status === "checking" ? inviteText("checking") : undefined}
      />,
    )
  }
  if (auth.status === "failed") {
    return shell(<BlockError message={t("optionsFailed")} onRetry={auth.retry} />)
  }
  if (invite.status === "failed") {
    const { token } = invite
    return shell(<BlockError message={inviteText("failed")} onRetry={() => verify(token)} />)
  }
  if (invite.status === "throttled") {
    return shell(<FormAlert>{throttle(invite.retryAfterSeconds)}</FormAlert>)
  }
  // 需要邀請卻沒有可用的邀請：不顯示表單，只說明怎麼取得邀請。
  if (options?.invite_required === true && inviteToken === null) {
    return shell(
      invite.status === "invalid" ? (
        <FormAlert>{inviteText("invalid")}</FormAlert>
      ) : (
        <p className="text-sm">{inviteText("required")}</p>
      ),
    )
  }

  return (
    <form method="post" noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      {title}
      {invite.status === "valid" ? (
        <p role="status" className="text-sm">
          {invite.groupName
            ? inviteText("validGroup", { group: invite.groupName })
            : inviteText("valid")}
        </p>
      ) : invite.status === "invalid" ? (
        <FormAlert>{inviteText("invalid")}</FormAlert>
      ) : firstAccount ? (
        <p role="status" className="text-sm">
          {inviteText("bootstrap")}
        </p>
      ) : null}
      {feedback.summary}
      <Field
        id={IDS.email}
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
      <UsernameField
        id={IDS.username}
        name="username"
        label={t("username")}
        hint={t("usernameHint")}
        autoComplete="username"
        error={feedback.fields.username}
        onChange={() => feedback.clearField("username")}
      />
      <PasswordField
        id={IDS.password}
        name="password"
        label={t("password")}
        hint={t("passwordHint")}
        autoComplete="new-password"
        error={feedback.fields.password}
        onChange={() => feedback.clearField("password")}
      />
      {feedback.form ? <FormAlert>{feedback.form}</FormAlert> : null}
      <SubmitButton pending={register.isPending}>{t("title")}</SubmitButton>
      <OAuthButtons providers={options?.providers ?? []} intent="signup" inviteToken={inviteToken} />
      {backToLogin}
    </form>
  )
}
