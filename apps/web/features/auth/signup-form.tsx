"use client"

import { postAuthDestination } from "@/lib/auth/household-invite"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { getApiErrorDetail, isApiError } from "@/lib/api/client"
import { useRegister } from "@/lib/auth/use-auth"

type SignupError = "emailTaken" | "usernameTaken" | "invalidForm" | "error"

export function SignupForm() {
  const t = useTranslations("signup")
  const router = useRouter()
  const register = useRegister()
  const [error, setError] = useState<SignupError | null>(null)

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
      })
      router.replace(postAuthDestination())
    } catch (err) {
      const detail = getApiErrorDetail(err)
      if (isApiError(err) && err.status === 409 && detail === "email already registered") {
        setError("emailTaken")
      } else if (isApiError(err) && err.status === 409 && detail === "username already taken") {
        setError("usernameTaken")
      } else {
        setError(isApiError(err) && err.status === 422 ? "invalidForm" : "error")
      }
    }
  }

  return (
    <form method="post" onSubmit={onSubmit} className="mx-auto flex w-full max-w-sm flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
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
      <Link href="/login" className="flex min-h-11 items-center justify-center text-sm text-primary underline underline-offset-4">
        {t("backToLogin")}
      </Link>
    </form>
  )
}
