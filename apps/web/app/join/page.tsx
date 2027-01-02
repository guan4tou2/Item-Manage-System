"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { BlockError, BlockLoading } from "@/components/common/block-state"
import { SiteBrand } from "@/components/common/site-brand"
import { Button } from "@/components/ui/button"
import { useAuthOptions } from "@/features/auth/use-auth-options"
import { getApiErrorDetail, isApiError } from "@/lib/api/client"
import { joinGroup, previewGroupInvitation } from "@/lib/api/groups"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAuthStore } from "@/lib/auth/auth-store"
import {
  captureHouseholdInvite,
  clearHouseholdInvite,
  pendingHouseholdInvite,
} from "@/lib/auth/household-invite"
import { startSignupWith } from "@/lib/auth/signup-invite"
import { formatDateTime } from "@/lib/format/date"

const UNAVAILABLE = "invitation unavailable"

/** 邀請已失效、已使用或不存在（伺服器對這三種情況回同一個答案）。 */
function isUnavailable(error: unknown): boolean {
  return isApiError(error) && error.status === 404 && getApiErrorDetail(error) === UNAVAILABLE
}

/** 伺服器還沒有預覽端點（舊版）：照樣可以加入，只是看不到邀請內容。 */
function isPreviewUnsupported(error: unknown): boolean {
  return isApiError(error) && (error.status === 404 || error.status === 405) && !isUnavailable(error)
}

/**
 * 家庭邀請頁：登入前後都先說明「誰的哪個家庭群組、加入後是什麼角色」，再讓人決定要不要加入。
 */
export default function JoinHouseholdPage() {
  const t = useTranslations()
  const locale = useLocale()
  const router = useRouter()
  const queryClient = useQueryClient()
  const describe = useApiErrorMessage()
  const token = useAuthStore((state) => state.accessToken)
  const user = useAuthStore((state) => state.user)
  const options = useAuthOptions()
  const [invite, setInvite] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const userId = user?.id ?? null

  useEffect(() => {
    captureHouseholdInvite()
    setInvite(pendingHouseholdInvite(userId))
    setReady(true)
  }, [userId])

  const preview = useQuery({
    queryKey: ["groups", "invitation-preview", invite],
    queryFn: () => previewGroupInvitation(invite as string),
    enabled: invite !== null,
    retry: false,
    staleTime: 60_000,
  })

  const join = useMutation({
    mutationFn: ({ code, accessToken }: { code: string; accessToken: string }) =>
      joinGroup(code, accessToken),
    onSuccess: (group) => {
      clearHouseholdInvite()
      void queryClient.invalidateQueries({ queryKey: ["groups"] })
      void queryClient.invalidateQueries({ queryKey: ["items"] })
      void queryClient.invalidateQueries({ queryKey: ["profile"] })
      toast.success(t("join.joined", { name: group.name }))
      router.replace(`/collaboration/groups/${group.id}`)
    },
  })

  // 已經在這一頁時再貼上另一條邀請連結只會改變網址片段，不會重新載入。
  const resetJoin = join.reset
  useEffect(() => {
    const onHashChange = () => {
      captureHouseholdInvite()
      resetJoin()
      setInvite(pendingHouseholdInvite(userId))
    }
    window.addEventListener("hashchange", onHashChange)
    return () => window.removeEventListener("hashchange", onHashChange)
  }, [userId, resetJoin])

  const unavailable = isUnavailable(preview.error) || isUnavailable(join.error)
  const alreadyMember = isApiError(join.error) && join.error.status === 409
  const details = preview.data

  // 失效的邀請不留在這個分頁，之後登入才不會又被帶回這裡。
  useEffect(() => {
    if (unavailable || alreadyMember) clearHouseholdInvite()
  }, [unavailable, alreadyMember])

  const home = token ? "/collaboration" : "/login"
  const homeLabel = token ? t("join.goFamily") : t("join.signIn")
  const title = details ? t("join.titleNamed", { name: details.group_name }) : t("join.title")

  let body: React.ReactNode
  if (!ready) {
    body = <BlockLoading rows={3} />
  } else if (!invite) {
    body = (
      <>
        <p className="text-sm">{t("join.missing")}</p>
        <Button asChild variant="outline">
          <Link href={home}>{homeLabel}</Link>
        </Button>
      </>
    )
  } else if (unavailable) {
    body = (
      <>
        <p role="alert" className="text-sm">{t("join.unavailable")}</p>
        <Button asChild variant="outline">
          <Link href={home}>{homeLabel}</Link>
        </Button>
      </>
    )
  } else if (alreadyMember) {
    body = (
      <>
        <p role="status" className="text-sm">
          {details ? t("join.alreadyMember", { name: details.group_name }) : t("join.alreadyMemberUnnamed")}
        </p>
        <Button asChild>
          <Link href={details ? `/collaboration/groups/${details.group_id}` : "/collaboration"}>
            {t("join.viewGroup")}
          </Link>
        </Button>
      </>
    )
  } else if (preview.isPending) {
    body = <BlockLoading rows={3} />
  } else if (preview.isError && !isPreviewUnsupported(preview.error)) {
    body = (
      <BlockError
        error={preview.error}
        retrying={preview.isFetching}
        onRetry={() => void preview.refetch()}
      />
    )
  } else {
    body = (
      <>
        {details ? (
          <dl className="divide-y border-y text-sm">
            <div className="flex gap-3 py-2.5">
              <dt className="w-24 shrink-0 text-muted-foreground">{t("join.group")}</dt>
              <dd className="min-w-0">
                {details.group_name}
                <span className="text-muted-foreground tabular-nums">
                  {t("join.memberCount", { count: details.member_count })}
                </span>
              </dd>
            </div>
            <div className="flex gap-3 py-2.5">
              <dt className="w-24 shrink-0 text-muted-foreground">{t("join.owner")}</dt>
              <dd className="min-w-0">{details.owner_username}</dd>
            </div>
            <div className="flex gap-3 py-2.5">
              <dt className="w-24 shrink-0 text-muted-foreground">{t("join.role")}</dt>
              <dd className="min-w-0 space-y-0.5">
                <p className="font-medium">{t(`collab.roles.${details.role}`)}</p>
                <p className="text-muted-foreground">{t(`collab.roles.can.${details.role}`)}</p>
                {details.viewer_hours ? (
                  <p className="text-muted-foreground tabular-nums">
                    {t("join.viewerHours", { hours: String(details.viewer_hours) })}
                  </p>
                ) : null}
              </dd>
            </div>
            <div className="flex gap-3 py-2.5">
              <dt className="w-24 shrink-0 text-muted-foreground">{t("join.expires")}</dt>
              <dd className="min-w-0 tabular-nums">{formatDateTime(details.expires_at, locale)}</dd>
            </div>
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">{t("join.noDetails")}</p>
        )}

        {token ? (
          <>
            {user ? (
              <p className="text-sm text-muted-foreground">
                {t("join.signedInAs", { username: user.username })}
              </p>
            ) : null}
            {join.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {describe(join.error, t("join.failed"))}
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button asChild variant="outline">
                <Link href="/collaboration" onClick={() => clearHouseholdInvite()}>
                  {t("join.cancel")}
                </Link>
              </Button>
              <Button
                disabled={join.isPending}
                onClick={() => join.mutate({ code: invite, accessToken: token })}
              >
                {t("join.accept")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm">{t(details?.can_sign_up ? "join.chooseAccount" : "join.signInFirst")}</p>
            <div className="flex flex-wrap gap-2">
              {details?.can_sign_up ? (
                <Button
                  onClick={() => {
                    // 建立帳號時就會加入，登入後不必再回到這一頁
                    startSignupWith(invite)
                    clearHouseholdInvite()
                    router.push("/signup")
                  }}
                >
                  {t("join.signUp")}
                </Button>
              ) : null}
              <Button asChild variant={details?.can_sign_up ? "outline" : "default"}>
                <Link href="/login">{t("join.signIn")}</Link>
              </Button>
              {options && !options.invite_required && !details?.can_sign_up ? (
                <Button asChild variant="outline">
                  <Link href="/signup">{t("join.signUp")}</Link>
                </Button>
              ) : null}
            </div>
            {options?.invite_required && !details?.can_sign_up ? (
              <p className="text-sm text-muted-foreground">{t("join.inviteOnly")}</p>
            ) : null}
          </>
        )}
      </>
    )
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-canvas px-4 py-8">
      <SiteBrand className="max-w-full text-lg print:hidden" />
      <section className="w-full max-w-[28rem] space-y-4 rounded-lg border bg-card p-5 text-card-foreground [overflow-wrap:anywhere] sm:p-8">
        <h1 className="text-2xl font-semibold leading-snug tracking-tight">{title}</h1>
        {body}
      </section>
    </main>
  )
}
