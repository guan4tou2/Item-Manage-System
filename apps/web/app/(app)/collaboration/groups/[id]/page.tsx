"use client"
import { PageFrame, PageTitle } from "@/components/common/page-frame"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { HouseholdInvite } from "@/components/collaboration/household-invite"
import { LineGroupBinding } from "@/components/collaboration/line-group-binding"
import { transferGroupOwnership } from "@/lib/api/groups"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useParams, useRouter } from "next/navigation"
import { useFormatter, useTranslations } from "next-intl"
import { toast } from "sonner"
import { AddMemberDialog } from "@/components/collaboration/add-member-dialog"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import type { GroupAssignableRole, GroupMember } from "@/lib/api/groups"
import { useDeleteGroup, useGroup, useRemoveGroupMember, useUpdateMemberRole } from "@/lib/hooks/use-groups"
import { useAuthStore } from "@/lib/auth/auth-store"

const ASSIGNABLE_ROLES: GroupAssignableRole[] = ["admin", "editor", "viewer"]

export default function GroupDetailPage() {
  const t = useTranslations()
  const format = useFormatter()
  const params = useParams()
  const router = useRouter()
  const id = String(params.id)
  const query = useGroup(id)
  const remove = useRemoveGroupMember(id)
  const del = useDeleteGroup()
  const updateRole = useUpdateMemberRole(id)
  const token = useAccessToken()
  const queryClient = useQueryClient()
  const transfer = useMutation({
    mutationFn: (userId: string) => transferGroupOwnership(id, userId, token),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["groups"] })
      toast.success(t("household.transferred"))
    },
    onError: () => toast.error(t("household.transferFailed")),
  })
  const currentUserId = useAuthStore((s) => s.user?.id ?? "")

  if (query.isLoading) return <PageFrame width="reading"><Skeleton className="h-8 w-60" /></PageFrame>
  if (!query.data) return (
    <PageFrame width="reading">
      <p role="alert">{t("household.loadFailed")}</p>
      <Button onClick={() => void query.refetch()}>{t("household.retry")}</Button>
    </PageFrame>
  )
  const g = query.data
  // Phase 30：owner／admin 可管理成員；editor／viewer 僅能檢視角色
  const canManage = g.my_role === "owner" || g.my_role === "admin"

  const changeRole = (member: GroupMember, role: string) => {
    if (role === member.role) return
    updateRole.mutate(
      { userId: member.user_id, role: role as GroupAssignableRole },
      {
        onSuccess: () =>
          toast.success(t("collab.groups.detail.roleChanged", { username: member.username })),
        onError: () => toast.error(t("collab.groups.detail.changeRoleFailed")),
      },
    )
  }

  return (
    <PageFrame width="reading">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem><BreadcrumbLink href="/collaboration">{t("collab.title")}</BreadcrumbLink></BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem><BreadcrumbPage>{g.name}</BreadcrumbPage></BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageTitle>{g.name}</PageTitle>
        {g.is_owner ? (
          <AlertDialog>
            <AlertDialogTrigger asChild><Button variant="outline" size="sm">{t("collab.groups.detail.delete")}</Button></AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("collab.groups.detail.delete")}</AlertDialogTitle>
                <AlertDialogDescription>{t("collab.groups.detail.confirmDelete")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("lists.new.cancel")}</AlertDialogCancel>
                <AlertDialogAction onClick={async () => { await del.mutateAsync(id); router.push("/collaboration") }}>{t("collab.groups.detail.delete")}</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm" disabled={remove.isPending}>{t("collab.groups.detail.leave")}</Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("collab.groups.detail.leave")}</AlertDialogTitle>
                <AlertDialogDescription>{t("household.leaveHint")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("household.cancel")}</AlertDialogCancel>
                <AlertDialogAction onClick={() => remove.mutate(currentUserId, {
                  onSuccess: () => router.push("/collaboration"),
                  onError: () => toast.error(t("household.leaveFailed")),
                })}>{t("collab.groups.detail.leave")}</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>

      {canManage ? <HouseholdInvite groupId={id} /> : null}

      <LineGroupBinding groupId={id} />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{t("collab.groups.memberCount", { count: g.member_count })}</h2>
            {canManage ? (
              <p className="text-xs text-muted-foreground">{t("collab.roles.hint")}</p>
            ) : null}
          </div>
          {canManage ? <AddMemberDialog groupId={id} /> : null}
        </div>
        <ul className="divide-y rounded-lg border bg-card">
          {g.members.map((m) => (
            <li key={m.user_id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{m.username}</p>
                {m.expires_at ? <p className="text-sm text-muted-foreground">{t("familyPlus.viewerUntil", {
                  date: format.dateTime(new Date(m.expires_at), { dateStyle: "medium", timeStyle: "short" }),
                })}</p> : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {m.role === "owner" ? (
                  <Badge variant="secondary">{t("collab.roles.owner")}</Badge>
                ) : canManage && !m.expires_at ? (
                  <Select
                    value={m.role}
                    onValueChange={(role) => changeRole(m, role)}
                    disabled={updateRole.isPending}
                  >
                    <SelectTrigger
                      className="h-9 w-32"
                      aria-label={t("collab.groups.detail.roleFor", { username: m.username })}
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
                  <Badge variant="outline">{t(`collab.roles.${m.role}`)}</Badge>
                )}
                {g.is_owner && m.role !== "owner" && !m.expires_at ? (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button variant="ghost" size="sm" disabled={transfer.isPending}>{t("household.transfer")}</Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>{t("household.transfer")}</AlertDialogTitle>
                        <AlertDialogDescription>{t("household.transferHint", { name: m.username })}</AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>{t("household.cancel")}</AlertDialogCancel>
                        <AlertDialogAction onClick={() => transfer.mutate(m.user_id)}>{t("household.transfer")}</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                ) : null}
                {canManage && m.role !== "owner" ? (
                  <Button variant="ghost" size="sm" onClick={() => remove.mutate(m.user_id)}>{t("collab.groups.detail.removeMember")}</Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </PageFrame>
  )
}
