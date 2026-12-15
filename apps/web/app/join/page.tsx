"use client"

import { SiteBrand } from "@/components/common/site-brand"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { joinGroup } from "@/lib/api/groups"
import { useAccessToken } from "@/lib/auth/use-auth"
import { HOUSEHOLD_INVITE_KEY } from "@/lib/auth/household-invite"

export default function JoinHouseholdPage() {
  const t = useTranslations("household")
  const router = useRouter()
  const queryClient = useQueryClient()
  const token = useAccessToken()
  const [invite, setInvite] = useState<string | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const fragment = window.location.hash.slice(1)
    if (/^[A-Za-z0-9_-]{43}$/.test(fragment)) {
      sessionStorage.setItem(HOUSEHOLD_INVITE_KEY, fragment)
      window.history.replaceState(null, "", "/join")
    }
    setInvite(sessionStorage.getItem(HOUSEHOLD_INVITE_KEY))
    setReady(true)
  }, [])

  const join = useMutation({
    mutationFn: ({ code, accessToken }: { code: string; accessToken: string }) =>
      joinGroup(code, accessToken),
    onSuccess: (group) => {
      sessionStorage.removeItem(HOUSEHOLD_INVITE_KEY)
      void queryClient.invalidateQueries({ queryKey: ["groups"] })
      void queryClient.invalidateQueries({ queryKey: ["items"] })
      void queryClient.invalidateQueries({ queryKey: ["profile"] })
      router.replace(`/collaboration/groups/${group.id}`)
    },
  })

  return (
    <main className="mx-auto max-w-md space-y-4 px-4 py-10 sm:py-20 [overflow-wrap:anywhere]">
      <SiteBrand className="max-w-full print:hidden" />
      <h1 className="text-2xl font-semibold">{t("join")}</h1>
      {!ready ? <p role="status">{t("loading")}</p> : !invite ? (
        <p>{t("missingInvitation")}</p>
      ) : !token ? (
        <>
          <p className="text-sm text-muted-foreground">{t("joinSignIn")}</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild><Link href="/login">{t("signIn")}</Link></Button>
            <Button variant="outline" asChild><Link href="/signup">{t("signUp")}</Link></Button>
          </div>
        </>
      ) : (
        <>
          <Button disabled={join.isPending} onClick={() => join.mutate({ code: invite, accessToken: token })}>
            {join.isPending ? t("loading") : t("accept")}
          </Button>
          {join.isError ? <p role="alert" className="text-sm text-destructive">{t("joinFailed")}</p> : null}
        </>
      )}
      {ready ? (
        <Button asChild variant="ghost" className="block w-fit px-0">
          <Link href={token ? "/collaboration" : "/"} onClick={() => sessionStorage.removeItem(HOUSEHOLD_INVITE_KEY)}>
            {t("cancel")}
          </Link>
        </Button>
      ) : null}
    </main>
  )
}
