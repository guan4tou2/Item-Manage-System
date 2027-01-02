"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { MoreHorizontal } from "lucide-react"
import { useParams, useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { useState } from "react"
import { toast } from "sonner"

import { HouseholdInvite } from "@/components/collaboration/household-invite"
import { LineGroupBinding } from "@/components/collaboration/line-group-binding"
import { BackLink } from "@/components/common/back-link"
import { BlockError, BlockLoading } from "@/components/common/block-state"
import { PageFrame, PageTitle } from "@/components/common/page-frame"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { rowMenuTrigger, useReturnFocus } from "@/lib/hooks/use-return-focus"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { isDeterministicFailure, parseApiError } from "@/lib/api/errors"
import type { GroupAssignableRole, GroupDetail, GroupMember } from "@/lib/api/groups"
import { transferGroupOwnership } from "@/lib/api/groups"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useAccessToken } from "@/lib/auth/use-auth"
import { formatDateTime } from "@/lib/format/date"
import {
  useDeleteGroup,
  useGroup,
  useRemoveGroupMember,
  useUpdateGroup,
  useUpdateMemberRole,
} from "@/lib/hooks/use-groups"

const ASSIGNABLE_ROLES: GroupAssignableRole[] = ["admin", "editor", "viewer"]
const ROLE_ORDER = ["owner", "admin", "editor", "viewer"] as const

type Confirm =
  | { kind: "remove"; member: GroupMember }
  | { kind: "transfer"; member: GroupMember }
  | { kind: "leave" }
  | { kind: "delete" }

/**
 * 家庭群組頁：誰在這個家、每個角色能做什麼、怎麼邀請、怎麼離開或移交。
 * 桌面把「成員與角色」放左欄、「邀請／LINE／離開」放右欄；手機依序往下排。
 * 沒有管理權的成員看到的是文字說明，而不是按了會失敗的按鈕。
 */
export default function GroupDetailPage() {
  const t = useTranslations()
  const locale = useLocale()
  const params = useParams()
  const router = useRouter()
  const describe = useApiErrorMessage()
  const id = String(params.id)
  const query = useGroup(id)
  const remove = useRemoveGroupMember(id)
  const del = useDeleteGroup()
  const rename = useUpdateGroup(id)
  const updateRole = useUpdateMemberRole(id)
  const token = useAccessToken()
  const queryClient = useQueryClient()
  const currentUserId = useAuthStore((state) => state.user?.id ?? "")
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const returnFocus = useReturnFocus()
  const [nameDraft, setNameDraft] = useState<string | null>(null)
  const transfer = useMutation({
    mutationFn: (userId: string) => transferGroupOwnership(id, userId, token),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["groups"] }),
  })

  if (!query.data) {
    return (
      <PageFrame width="reading">
        <BackLink href="/collaboration">{t("collab.title")}</BackLink>
        {query.isError ? (
          <BlockError
            error={query.error}
            message={parseApiError(query.error).kind === "notFound" ? t("collab.group.notFound") : undefined}
            retrying={query.isFetching}
            onRetry={isDeterministicFailure(query.error) ? undefined : () => void query.refetch()}
          />
        ) : (
          <BlockLoading rows={4} />
        )}
      </PageFrame>
    )
  }

  const g: GroupDetail = query.data
  // owner／admin 可管理成員；editor／viewer 只能看。
  const canManage = g.my_role === "owner" || g.my_role === "admin"
  const busy = remove.isPending || del.isPending || transfer.isPending

  const changeRole = (member: GroupMember, role: string) => {
    if (role === member.role) return
    updateRole.mutate(
      { userId: member.user_id, role: role as GroupAssignableRole },
      {
        onSuccess: () =>
          toast.success(t("collab.groups.detail.roleChanged", { username: member.username })),
        onError: (error) => toast.error(describe(error, t("collab.groups.detail.changeRoleFailed"))),
      },
    )
  }

  const submitRename = () => {
    const name = (nameDraft ?? "").trim()
    if (!name || name === g.name) {
      setNameDraft(null)
      return
    }
    rename.mutate(
      { name },
      {
        onSuccess: () => {
          setNameDraft(null)
          toast.success(t("collab.group.renamed", { name }))
        },
        onError: (error) => toast.error(describe(error, t("collab.group.renameFailed"))),
      },
    )
  }

  const runConfirm = () => {
    if (!confirm) return
    const close = () => setConfirm(null)
    if (confirm.kind === "remove") {
      const { member } = confirm
      remove.mutate(member.user_id, {
        onSuccess: () => {
          close()
          toast.success(t("collab.members.removed", { username: member.username }))
        },
        onError: (error) => toast.error(describe(error, t("collab.members.removeFailed"))),
      })
    } else if (confirm.kind === "transfer") {
      const { member } = confirm
      transfer.mutate(member.user_id, {
        onSuccess: () => {
          close()
          toast.success(t("collab.group.transferred", { username: member.username }))
        },
        onError: (error) => toast.error(describe(error, t("collab.group.transferFailed"))),
      })
    } else if (confirm.kind === "leave") {
      remove.mutate(currentUserId, {
        onSuccess: () => {
          toast.success(t("collab.group.left", { name: g.name }))
          router.push("/collaboration")
        },
        onError: (error) => toast.error(describe(error, t("collab.group.leaveFailed"))),
      })
    } else {
      del.mutate(id, {
        onSuccess: () => {
          toast.success(t("collab.group.deleted", { name: g.name }))
          router.push("/collaboration")
        },
        onError: (error) => toast.error(describe(error, t("collab.group.deleteFailed"))),
      })
    }
  }

  const dialog = confirm
    ? confirm.kind === "remove"
      ? {
          title: t("collab.members.removeTitle", { username: confirm.member.username, name: g.name }),
          body: t("collab.members.removeBody"),
          action: t("collab.members.remove"),
          destructive: true,
        }
      : confirm.kind === "transfer"
        ? {
            title: t("collab.group.transferTitle", { username: confirm.member.username, name: g.name }),
            body: t("collab.group.transferBody"),
            action: t("collab.group.transfer"),
            destructive: false,
          }
        : confirm.kind === "leave"
          ? {
              title: t("collab.group.leaveTitle", { name: g.name }),
              body: t("collab.group.leaveBody"),
              action: t("collab.group.leave"),
              destructive: true,
            }
          : {
              title: t("collab.group.deleteTitle", { name: g.name }),
              body: t("collab.group.deleteBody", { count: g.member_count }),
              action: t("collab.group.delete"),
              destructive: true,
            }
    : null

  return (
    <PageFrame width="reading">
      <BackLink href="/collaboration">{t("collab.title")}</BackLink>

      <div className="space-y-1">
        {nameDraft !== null ? (
          <form method="post"
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              submitRename()
            }}
          >
            <Input
              autoFocus
              value={nameDraft}
              maxLength={100}
              aria-label={t("collab.group.nameLabel")}
              className="min-w-0 flex-1 basis-56 text-base"
              onChange={(event) => setNameDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setNameDraft(null)
              }}
            />
            <Button type="button" variant="outline" onClick={() => setNameDraft(null)}>
              {t("collab.cancel")}
            </Button>
            <Button type="submit" disabled={rename.isPending || !nameDraft.trim()}>
              {t("collab.group.saveName")}
            </Button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <PageTitle>{g.name}</PageTitle>
            {canManage ? (
              <Button variant="outline" size="sm" onClick={() => setNameDraft(g.name)}>
                {t("collab.group.rename")}
              </Button>
            ) : null}
          </div>
        )}
        <p className="max-w-measure text-sm text-muted-foreground">
          {t("collab.group.yourRole", { role: t(`collab.roles.${g.my_role}`) })}
          {t(`collab.roles.can.${g.my_role}`)}
        </p>
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-10">
        <div className="space-y-8">
          <section aria-labelledby="group-members-heading" className="space-y-2">
            <h2 id="group-members-heading" className="text-base font-semibold">
              {t("collab.members.heading", { count: g.member_count })}
            </h2>
            <ul role="list" className="divide-y border-y">
              {g.members.map((member) => {
                const isSelf = member.user_id === currentUserId
                const isOwnerRow = member.role === "owner"
                const canChangeRole = canManage && !isOwnerRow && !member.expires_at
                const canTransfer = g.is_owner && !isOwnerRow && !member.expires_at
                const canRemove = canManage && !isOwnerRow && !isSelf
                return (
                  <li key={member.user_id} className="flex min-h-11 items-center gap-2 py-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium [overflow-wrap:anywhere]">
                        {member.username}
                        {isSelf ? (
                          <span className="font-normal text-muted-foreground">{t("collab.members.you")}</span>
                        ) : null}
                      </p>
                      {member.expires_at ? (
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {t("collab.members.accessUntil", {
                            date: formatDateTime(member.expires_at, locale),
                          })}
                        </p>
                      ) : null}
                    </div>
                    {canChangeRole ? (
                      <Select
                        value={member.role}
                        onValueChange={(role) => changeRole(member, role)}
                        disabled={updateRole.isPending}
                      >
                        <SelectTrigger
                          className="min-h-11 w-28 shrink-0 sm:min-h-9"
                          aria-label={t("collab.groups.detail.roleFor", { username: member.username })}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {ASSIGNABLE_ROLES.map((role) => (
                            <SelectItem key={role} value={role}>{t(`collab.roles.${role}`)}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <span className="shrink-0 text-sm text-muted-foreground">
                        {t(`collab.roles.${member.role}`)}
                      </span>
                    )}
                    {canTransfer || canRemove ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="shrink-0"
                            aria-label={t("collab.members.actionsFor", { username: member.username })}
                            data-row-menu={`member-${member.user_id}`}
                          >
                            <MoreHorizontal aria-hidden />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {canTransfer ? (
                            <DropdownMenuItem
                              onSelect={() => {
                                returnFocus.remember(rowMenuTrigger("member", member.user_id))
                                setConfirm({ kind: "transfer", member })
                              }}
                            >
                              {t("collab.group.transfer")}
                            </DropdownMenuItem>
                          ) : null}
                          {canRemove ? (
                            <DropdownMenuItem
                              onSelect={() => {
                                returnFocus.remember(rowMenuTrigger("member", member.user_id))
                                setConfirm({ kind: "remove", member })
                              }}
                            >
                              {t("collab.members.remove")}
                            </DropdownMenuItem>
                          ) : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : canManage ? (
                      // 對齊有選單的列
                      <span aria-hidden className="size-11 shrink-0" />
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </section>

          <section aria-labelledby="group-roles-heading" className="space-y-2">
            <h2 id="group-roles-heading" className="text-base font-semibold">
              {t("collab.roles.heading")}
            </h2>
            <dl className="max-w-measure space-y-1.5 text-sm">
              {ROLE_ORDER.map((role) => (
                <div key={role} className="flex gap-3">
                  <dt className="w-16 shrink-0 font-medium">{t(`collab.roles.${role}`)}</dt>
                  <dd className="min-w-0 text-muted-foreground">{t(`collab.roles.can.${role}`)}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>

        <div className="space-y-8">
          {canManage ? (
            <HouseholdInvite groupId={id} />
          ) : (
            <section aria-labelledby="group-invite-heading" className="space-y-2">
              <h2 id="group-invite-heading" className="text-base font-semibold">
                {t("collab.invite.title")}
              </h2>
              <p className="max-w-measure text-sm text-muted-foreground">
                {t("collab.invite.managersOnly", { owner: g.owner_username })}
              </p>
            </section>
          )}

          <LineGroupBinding groupId={id} />

          <section aria-labelledby="group-leave-heading" className="space-y-2">
            <h2 id="group-leave-heading" className="text-base font-semibold">
              {g.is_owner ? t("collab.group.ownerExitHeading") : t("collab.group.leave")}
            </h2>
            <p className="max-w-measure text-sm text-muted-foreground">
              {g.is_owner ? t("collab.group.ownerExitBody") : t("collab.group.leaveBody")}
            </p>
            {g.is_owner ? (
              <Button variant="outline" size="sm" disabled={busy} onClick={(event) => {
                  returnFocus.remember(event.currentTarget)
                  setConfirm({ kind: "delete" })
                }}
              >
                {t("collab.group.delete")}
              </Button>
            ) : (
              <Button variant="outline" size="sm" disabled={busy} onClick={(event) => {
                  returnFocus.remember(event.currentTarget)
                  setConfirm({ kind: "leave" })
                }}
              >
                {t("collab.group.leave")}
              </Button>
            )}
          </section>
        </div>
      </div>

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirm(null)
        }}
      >
        {dialog ? (
          <AlertDialogContent onCloseAutoFocus={returnFocus.onCloseAutoFocus}>
            <AlertDialogHeader>
              <AlertDialogTitle>{dialog.title}</AlertDialogTitle>
              <AlertDialogDescription>{dialog.body}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("collab.cancel")}</AlertDialogCancel>
              <AlertDialogAction
                variant={dialog.destructive ? "destructive" : "default"}
                disabled={busy}
                onClick={(event) => {
                  // 失敗時留在對話框裡，讓人看得到原因後再決定
                  event.preventDefault()
                  runConfirm()
                }}
              >
                {dialog.action}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        ) : null}
      </AlertDialog>
    </PageFrame>
  )
}
