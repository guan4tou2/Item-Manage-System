"use client"
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"

import { QueryBlock } from "@/components/common/block-state"
import { ConfirmAction } from "@/components/settings/confirm-action"
import { TextField, focusFirstInvalid } from "@/components/settings/form-field"
import { SettingsSection } from "@/components/settings/settings-page-shell"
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
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { householdInviteLink } from "@/lib/auth/household-invite"
import { signupInviteLink } from "@/lib/auth/signup-invite"
import { formatDateTime } from "@/lib/format/date"
import { useAuthOptions } from "@/features/auth/use-auth-options"
import { useGroups } from "@/lib/hooks/use-groups"
import { useCreateInvite, useInvites, useRevokeInvite } from "@/lib/hooks/use-invites"

const NO_GROUP = "none"
const ROLES: readonly InviteGroupRole[] = ["editor", "viewer", "admin"]

function inRange(value: string, min: number, max: number): number | null {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : null
}

/**
 * 邀請：建立連結 → 複製或分享 → 在清單看狀態（可使用／已用完／已過期／已撤銷）→ 撤銷。
 * 桌面清單是表格，手機每筆一列。
 */
export function InvitesPanel() {
  const t = useTranslations("invites.admin")
  const locale = useLocale()
  const describe = useApiErrorMessage()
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
  const [errors, setErrors] = useState<{ days?: string; uses?: string }>({})
  const [link, setLink] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function"

  // 只能邀進自己管理的群組（擁有者或群組管理員），與後端的檢查一致。
  const manageable = (groups.data ?? []).filter(
    (group) => group.is_owner || group.my_role === "admin",
  )

  const onCreate = async () => {
    if (create.isPending) return
    const expires = inRange(days, 1, 30)
    const uses = inRange(maxUses, 1, 50)
    const next = {
      days: expires === null ? t("create.expiresError") : undefined,
      uses: uses === null ? t("create.maxUsesError") : undefined,
    }
    setErrors(next)
    if (expires === null || uses === null) {
      return focusFirstInvalid(["invite-days", "invite-uses"], { "invite-days": next.days, "invite-uses": next.uses })
    }
    try {
      const created = await create.mutateAsync({
        ...(note.trim() ? { note: note.trim() } : {}),
        expires_in_days: expires,
        max_uses: uses,
        ...(groupId !== NO_GROUP ? { group_id: groupId, group_role: role } : {}),
      })
      // 連結只在這裡組一次：token 放在 `#` 之後，不會送到伺服器。
      // 指定了家庭群組的，已經有帳號的家人也能用同一條加入。
      const toLink = created.group_id ? householdInviteLink : signupInviteLink
      setLink(toLink(window.location.origin, created.token))
      setCopied(false)
      setNote("")
    } catch (error) {
      toast.error(describe(error, t("create.failed")))
    }
  }

  const onCopy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      toast.success(t("created.copied"))
    } catch {
      toast.error(t("created.copyFailed"))
    }
  }

  const onShare = async () => {
    if (!link) return
    try {
      await navigator.share({ url: link })
    } catch {
      // 使用者取消分享不算錯誤
    }
  }

  const onRevoke = async (invite: InviteRead) => {
    try {
      await revoke.mutateAsync(invite.id)
      toast.success(t("revoked"))
    } catch (error) {
      toast.error(describe(error, t("revokeFailed")))
    }
  }

  const label = (invite: InviteRead) => invite.note ?? t("noNote", { prefix: invite.token_prefix })
  const statusClass = (invite: InviteRead) => (invite.status === "active" ? "" : "text-muted-foreground")
  const joins = (invite: InviteRead) =>
    invite.group_name && invite.group_role
      ? t("group", { group: invite.group_name, role: t(`roles.${invite.group_role}`) })
      : null
  const revokeButton = (invite: InviteRead) =>
    invite.status === "active" ? (
      <ConfirmAction
        trigger={
          <Button size="sm" variant="outline" disabled={revoke.isPending}>
            {t("revoke")}
          </Button>
        }
        title={t("revokeTitle", { name: label(invite) })}
        body={t("revokeBody")}
        confirmLabel={t("confirmRevoke")}
        cancelLabel={t("cancel")}
        onConfirm={() => void onRevoke(invite)}
      />
    ) : null

  return (
    <div className="space-y-6">
      {options?.registration_mode === "open" ? (
        <p className="max-w-measure text-sm text-muted-foreground">{t("modeOpen")}</p>
      ) : null}

      <SettingsSection id="invite-create-title" title={t("create.title")}>
        <form method="post"
          noValidate
          className="max-w-md space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void onCreate()
          }}
        >
          <TextField
            id="invite-note"
            label={t("create.note")}
            value={note}
            maxLength={100}
            hint={t("create.noteHint")}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="grid grid-cols-2 gap-4">
            <TextField
              id="invite-days"
              label={t("create.expires")}
              type="number"
              inputMode="numeric"
              min={1}
              max={30}
              value={days}
              error={errors.days}
              onChange={(event) => {
                setDays(event.target.value)
                setErrors((value) => ({ ...value, days: undefined }))
              }}
            />
            <TextField
              id="invite-uses"
              label={t("create.maxUses")}
              type="number"
              inputMode="numeric"
              min={1}
              max={50}
              value={maxUses}
              error={errors.uses}
              onChange={(event) => {
                setMaxUses(event.target.value)
                setErrors((value) => ({ ...value, uses: undefined }))
              }}
            />
          </div>
          {manageable.length > 0 ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="invite-group">{t("create.group")}</Label>
                <Select value={groupId} onValueChange={setGroupId}>
                  <SelectTrigger id="invite-group">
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
                    <SelectTrigger id="invite-role">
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
          <Button type="submit" disabled={create.isPending} aria-busy={create.isPending}>
            {t("create.submit")}
          </Button>
        </form>

        {link ? (
          <div role="status" className="max-w-measure space-y-2 rounded-md border border-input p-3">
            <Label htmlFor="invite-link">{t("created.title")}</Label>
            <Input
              id="invite-link"
              readOnly
              value={link}
              className="font-mono text-xs"
              onFocus={(event) => event.currentTarget.select()}
            />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void onCopy()}>
                {copied ? t("created.copied") : t("created.copy")}
              </Button>
              {canShare ? (
                <Button size="sm" variant="outline" onClick={() => void onShare()}>
                  {t("created.share")}
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => setLink(null)}>
                {t("created.done")}
              </Button>
            </div>
          </div>
        ) : null}
      </SettingsSection>

      <SettingsSection id="invite-list-title" title={t("list.title")}>
        <QueryBlock
          query={invites}
          isEmpty={(rows) => rows.length === 0}
          empty={t("list.empty")}
          errorMessage={t("list.loadError")}
        >
          {(rows) => (
            <>
              <table className="hidden w-full text-sm lg:table">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th scope="col" className="py-2 pr-4 font-medium">{t("cols.note")}</th>
                    <th scope="col" className="py-2 pr-4 font-medium">{t("cols.status")}</th>
                    <th scope="col" className="py-2 pr-4 font-medium">{t("cols.uses")}</th>
                    <th scope="col" className="py-2 pr-4 font-medium">{t("cols.expires")}</th>
                    <th scope="col" className="py-2 pr-4 font-medium">{t("cols.created")}</th>
                    <th scope="col" className="py-2 font-medium">
                      <span className="sr-only">{t("cols.actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((invite) => (
                    <tr key={invite.id} className="border-b align-top">
                      <th scope="row" className="py-2 pr-4 text-left font-medium [overflow-wrap:anywhere]">
                        {label(invite)}
                        {joins(invite) ? (
                          <span className="block text-xs font-normal text-muted-foreground">{joins(invite)}</span>
                        ) : null}
                      </th>
                      <td className={`py-2 pr-4 ${statusClass(invite)}`}>{t(`status.${invite.status}`)}</td>
                      <td className="py-2 pr-4 tabular-nums">
                        {t("uses", { used: invite.use_count, max: invite.max_uses })}
                      </td>
                      <td className="py-2 pr-4 tabular-nums">{formatDateTime(invite.expires_at, locale)}</td>
                      <td className="py-2 pr-4 tabular-nums text-muted-foreground">
                        {invite.created_by_username
                          ? t("createdBy", {
                              user: invite.created_by_username,
                              date: formatDateTime(invite.created_at, locale),
                            })
                          : formatDateTime(invite.created_at, locale)}
                      </td>
                      <td className="py-1">{revokeButton(invite)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul role="list" className="divide-y border-y lg:hidden">
                {rows.map((invite) => (
                  <li key={invite.id} className="flex items-start justify-between gap-3 py-3 text-sm">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-medium [overflow-wrap:anywhere]">{label(invite)}</p>
                      <p className={statusClass(invite)}>
                        {t(`status.${invite.status}`)}
                        <span className="tabular-nums text-muted-foreground">
                          {t("usesInline", { used: invite.use_count, max: invite.max_uses })}
                        </span>
                      </p>
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {t("expires", { date: formatDateTime(invite.expires_at, locale) })}
                      </p>
                      {joins(invite) ? (
                        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{joins(invite)}</p>
                      ) : null}
                    </div>
                    {revokeButton(invite)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </QueryBlock>
      </SettingsSection>
    </div>
  )
}
