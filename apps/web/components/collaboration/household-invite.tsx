"use client"

import { useMutation } from "@tanstack/react-query"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useId, useRef, useState } from "react"
import { toast } from "sonner"

import { AddMemberDialog } from "@/components/collaboration/add-member-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAuthOptions } from "@/features/auth/use-auth-options"
import { createGroupInvitation, type GroupAssignableRole } from "@/lib/api/groups"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAuthStore } from "@/lib/auth/auth-store"
import { householdInviteLink } from "@/lib/auth/household-invite"
import { useAccessToken } from "@/lib/auth/use-auth"

const ROLES: readonly GroupAssignableRole[] = ["editor", "admin", "viewer"]
const VIEWER_HOURS = [0, 1, 24, 168] as const

/**
 * 邀請家人加入家庭群組（只給擁有者與管理員）：
 * 產生一次性的邀請連結與 QR Code。網站管理員產生的連結，對方有沒有帳號都能用；
 * 其他人產生的只能給已經有帳號的家人，畫面會說明。
 */
export function HouseholdInvite({ groupId }: { groupId: string }) {
  const t = useTranslations("collab.invite")
  const roles = useTranslations("collab.roles")
  const describe = useApiErrorMessage()
  const token = useAccessToken()
  const options = useAuthOptions()
  const isSiteAdmin = useAuthStore((state) => state.user?.is_admin ?? false)
  const baseId = useId()
  const [viewerHours, setViewerHours] = useState<number>(0)
  const [role, setRole] = useState<GroupAssignableRole>("editor")
  const [link, setLink] = useState("")
  const [qr, setQr] = useState("")
  const [canShare] = useState(() => typeof navigator !== "undefined" && typeof navigator.share === "function")
  const input = useRef<HTMLInputElement>(null)

  const invitation = useMutation({
    mutationFn: () =>
      createGroupInvitation(groupId, role, token, role === "viewer" && viewerHours ? viewerHours : undefined),
    onSuccess: async (data) => {
      const url = householdInviteLink(window.location.origin, data.token)
      setLink(url)
      setQr("")
      try {
        const { default: bwip } = await import("bwip-js")
        const svg = bwip.toSVG({
          bcid: "qrcode", text: url, scale: 4, padding: 4, backgroundcolor: "FFFFFF",
        })
        setQr(`data:image/svg+xml,${encodeURIComponent(svg)}`)
      } catch {
        toast.error(t("qrFailed"))
      }
    },
    onError: (error) => toast.error(describe(error, t("failed"))),
  })

  // 換了角色或期限，畫面上的連結就不再是「現在選的條件」，收起來避免送錯。
  const reset = () => {
    setLink("")
    setQr("")
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      toast.success(t("copied"))
    } catch {
      input.current?.focus()
      input.current?.select()
    }
  }

  const share = async () => {
    try {
      await navigator.share({ url: link })
    } catch {
      // 使用者取消分享不算錯誤
    }
  }

  const inviteOnly = options?.registration_mode === "invite"
  const limited = role === "viewer" && viewerHours > 0
  // 一條連結就能建立帳號並加入：與伺服器的規則一致
  const opensAccount = inviteOnly && isSiteAdmin && !limited

  return (
    <section className="space-y-3" aria-labelledby={`${baseId}-heading`}>
      <h2 id={`${baseId}-heading`} className="text-base font-semibold">{t("title")}</h2>
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-32 flex-1 gap-1.5">
          <Label htmlFor={`${baseId}-role`}>{t("role")}</Label>
          <Select
            value={role}
            onValueChange={(value: GroupAssignableRole) => {
              setRole(value)
              reset()
            }}
          >
            <SelectTrigger id={`${baseId}-role`} className="min-h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              {ROLES.map((value) => (
                <SelectItem key={value} value={value}>{roles(value)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {role === "viewer" ? (
          <div className="grid min-w-32 flex-1 gap-1.5">
            <Label htmlFor={`${baseId}-hours`}>{t("duration")}</Label>
            <Select
              value={String(viewerHours)}
              onValueChange={(value) => {
                setViewerHours(Number(value))
                reset()
              }}
            >
              <SelectTrigger id={`${baseId}-hours`} className="min-h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                {VIEWER_HOURS.map((hours) => (
                  <SelectItem key={hours} value={String(hours)}>
                    {hours === 0 ? t("unlimited") : t("hours", { hours: String(hours) })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <Button disabled={invitation.isPending} onClick={() => invitation.mutate()}>
          {t("create")}
        </Button>
      </div>
      <p className="max-w-measure text-sm text-muted-foreground">
        {t(`summary.${role}`)}
        {t(opensAccount ? "rulesSignup" : "rules")}
        {inviteOnly && !opensAccount ? t(isSiteAdmin ? "limitedNeedsAccount" : "needsAccount") : null}
      </p>

      {link ? (
        <div className="space-y-2">
          <Label htmlFor={`${baseId}-link`}>{t("link")}</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={`${baseId}-link`}
              className="min-w-0 flex-1 basis-48 font-mono text-sm"
              readOnly
              value={link}
              ref={input}
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button variant="outline" onClick={() => void copy()}>{t("copy")}</Button>
            {canShare ? <Button variant="outline" onClick={() => void share()}>{t("share")}</Button> : null}
          </div>
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element -- generated locally as a data URL
            <img src={qr} width={160} height={160} alt={t("qr")} className="rounded-sm border" />
          ) : null}
        </div>
      ) : null}

      <div className="space-y-2 border-t pt-3">
        <p className="max-w-measure text-sm">{t("existingAccount")}</p>
        <AddMemberDialog groupId={groupId} />
      </div>

      {inviteOnly && isSiteAdmin ? (
        <p className="text-sm">
          <Link href="/settings/invites" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">
            {t("manageSignupInvites")}
          </Link>
        </p>
      ) : null}
    </section>
  )
}
