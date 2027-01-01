"use client"
import { useState } from "react"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { InviteGroupRole, InviteRead } from "@/lib/api/invites"
import { signupInviteLink } from "@/lib/auth/signup-invite"
import { useAuthOptions } from "@/features/auth/use-auth-options"
import { useGroups } from "@/lib/hooks/use-groups"
import { useCreateInvite, useInvites, useRevokeInvite } from "@/lib/hooks/use-invites"

const NO_GROUP = "none"
const ROLES: readonly InviteGroupRole[] = ["editor", "viewer", "admin"]

function clamp(value: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback
}

export function InvitesPanel() {
  const t = useTranslations("invites.admin")
  const options = useAuthOptions()
  const invites = useInvites()
  const groups = useGroups()
  const create = useCreateInvite()
  const revoke = useRevokeInvite()

  const [note, setNote] = useState("")
  const [days, setDays] = useState("7")
  const [maxUses, setMaxUses] = useState("1")
  const [groupId, setGroupId] = useState(NO_GROUP)
  const [role, setRole] = useState<InviteGroupRole>("editor")
  const [link, setLink] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  // 只能邀進自己管理的群組（擁有者或群組管理員），與後端的檢查一致。
  const manageable = (groups.data ?? []).filter(
    (group) => group.is_owner || group.my_role === "admin",
  )

  const onCreate = async () => {
    try {
      const created = await create.mutateAsync({
        ...(note.trim() ? { note: note.trim() } : {}),
        expires_in_days: clamp(days, 1, 30, 7),
        max_uses: clamp(maxUses, 1, 50, 1),
        ...(groupId !== NO_GROUP ? { group_id: groupId, group_role: role } : {}),
      })
      // 連結只在這裡組一次：token 放在 `#` 之後，不會送到伺服器。
      setLink(signupInviteLink(window.location.origin, created.token))
      setCopied(false)
      setNote("")
    } catch {
      toast.error(t("create.failed"))
    }
  }

  const onCopy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
    } catch {
      toast.error(t("created.copyFailed"))
    }
  }

  const onRevoke = async (invite: InviteRead) => {
    try {
      await revoke.mutateAsync(invite.id)
      toast.success(t("revoked"))
    } catch {
      toast.error(t("revokeFailed"))
    }
  }

  const rows = invites.data ?? []

  return (
    <div className="max-w-3xl space-y-6">
      {options ? (
        <p className="text-sm text-muted-foreground">
          {t(options.registration_mode === "invite" ? "modeInvite" : "modeOpen")}
        </p>
      ) : null}

      {link ? (
        <div role="status" className="space-y-2 rounded-sm border border-amber-500 bg-amber-50 p-3 text-sm dark:bg-amber-950">
          <p className="font-medium">{t("created.title")}</p>
          <code className="block break-all rounded-sm bg-background p-2 font-mono text-xs">{link}</code>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={onCopy}>
              {copied ? t("created.copied") : t("created.copy")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setLink(null)}>
              {t("created.done")}
            </Button>
          </div>
        </div>
      ) : null}

      <form
        className="space-y-4 rounded-lg border bg-card p-4"
        onSubmit={(event) => {
          event.preventDefault()
          void onCreate()
        }}
      >
        <h2 className="text-base font-semibold">{t("create.title")}</h2>
        <div className="space-y-1.5">
          <Label htmlFor="invite-note">{t("create.note")}</Label>
          <Input
            id="invite-note"
            value={note}
            maxLength={100}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t("create.notePlaceholder")}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="invite-days">{t("create.expires")}</Label>
            <Input
              id="invite-days"
              type="number"
              inputMode="numeric"
              min={1}
              max={30}
              value={days}
              onChange={(event) => setDays(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="invite-uses">{t("create.maxUses")}</Label>
            <Input
              id="invite-uses"
              type="number"
              inputMode="numeric"
              min={1}
              max={50}
              value={maxUses}
              onChange={(event) => setMaxUses(event.target.value)}
            />
          </div>
        </div>
        {manageable.length > 0 ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="invite-group">{t("create.group")}</Label>
              <Select value={groupId} onValueChange={setGroupId}>
                <SelectTrigger id="invite-group" aria-label={t("create.group")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_GROUP}>{t("create.groupNone")}</SelectItem>
                  {manageable.map((group) => (
                    <SelectItem key={group.id} value={group.id}>
                      {group.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {groupId !== NO_GROUP ? (
              <div className="space-y-1.5">
                <Label htmlFor="invite-role">{t("create.role")}</Label>
                <Select value={role} onValueChange={(value) => setRole(value as InviteGroupRole)}>
                  <SelectTrigger id="invite-role" aria-label={t("create.role")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ROLES.map((value) => (
                      <SelectItem key={value} value={value}>
                        {t(`roles.${value}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </div>
        ) : null}
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? t("create.submitting") : t("create.submit")}
        </Button>
      </form>

      <section className="space-y-3" aria-labelledby="invite-list-title">
        <h2 id="invite-list-title" className="text-base font-semibold">{t("list.title")}</h2>
        {invites.isLoading ? (
          <div
            aria-busy="true"
            aria-label={t("list.loading")}
            className="h-24 animate-pulse rounded-lg border bg-muted/40"
          />
        ) : invites.isError ? (
          <div className="space-y-2 rounded-sm border border-dashed p-4">
            <p className="text-sm text-muted-foreground">{t("list.loadError")}</p>
            <Button size="sm" variant="outline" onClick={() => invites.refetch()}>
              {t("list.retry")}
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("list.empty")}</p>
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {rows.map((invite) => (
              <li key={invite.id} className="flex flex-wrap items-start justify-between gap-3 p-3 text-sm">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium [overflow-wrap:anywhere]">
                      {invite.note ?? t("noNote")}
                    </span>
                    <Badge variant={invite.status === "active" ? "default" : "secondary"}>
                      {t(`status.${invite.status}`)}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground">
                    {t("prefix")} <code className="font-mono">{invite.token_prefix}</code>
                    {" · "}
                    <span className="tabular-nums">
                      {t("uses", { used: invite.use_count, max: invite.max_uses })}
                    </span>
                    {" · "}
                    {t("expires", { date: new Date(invite.expires_at).toLocaleString() })}
                  </p>
                  {invite.group_name && invite.group_role ? (
                    <p className="text-muted-foreground [overflow-wrap:anywhere]">
                      {t("group", { group: invite.group_name, role: t(`roles.${invite.group_role}`) })}
                    </p>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    {invite.created_by_username
                      ? t("createdBy", {
                          user: invite.created_by_username,
                          date: new Date(invite.created_at).toLocaleString(),
                        })
                      : t("createdAt", { date: new Date(invite.created_at).toLocaleString() })}
                  </p>
                </div>
                {invite.status === "active" ? (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button size="sm" variant="outline" disabled={revoke.isPending}>
                        {t("revoke")}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>{t("revokeTitle")}</AlertDialogTitle>
                        <AlertDialogDescription>{t("revokeBody")}</AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                        <AlertDialogAction
                          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                          onClick={() => void onRevoke(invite)}
                        >
                          {t("confirmRevoke")}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
