"use client"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { QueryBlock } from "@/components/common/block-state"
import { showUndoToast } from "@/components/common/undo-toast"
import { Button } from "@/components/ui/button"
import type { AdminUser } from "@/lib/api/admin"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useAdminUsers, useSendTestNotification, useSetUserActive } from "@/lib/hooks/use-admin"

/**
 * 成員管理：停用／啟用帳號。停用可以馬上復原，所以不跳確認框，改用可復原的提示（§7.4）。
 * 桌面是表格，手機每位成員一列、操作在下方。
 */
export function AdminUsersPanel() {
  const t = useTranslations("settings.admin")
  const undoLabel = useTranslations("state")("undo")
  const query = useAdminUsers(true)
  const setActive = useSetUserActive()
  const sendTest = useSendTestNotification()
  const describe = useApiErrorMessage()
  const currentUserId = useAuthStore((s) => s.user?.id ?? "")

  const change = async (user: AdminUser, isActive: boolean, undoable: boolean) => {
    try {
      await setActive.mutateAsync({ userId: user.id, isActive })
      if (!isActive && undoable) {
        showUndoToast(t("deactivated", { name: user.username }), {
          undoLabel,
          onUndo: () => change(user, true, false),
        })
      } else {
        toast.success(t(isActive ? "activated" : "deactivated", { name: user.username }))
      }
    } catch (error) {
      toast.error(describe(error, t("errors.updateFailed")))
    }
  }

  const onSendTest = async (user: AdminUser) => {
    try {
      await sendTest.mutateAsync(user.id)
      toast.success(t("testSent", { name: user.username }))
    } catch (error) {
      toast.error(describe(error, t("errors.testFailed")))
    }
  }

  const status = (user: AdminUser) =>
    [user.is_admin ? t("status.admin") : null, user.is_active ? null : t("status.inactive")]
      .filter(Boolean)
      .join(t("status.separator")) || t("status.active")

  const actions = (user: AdminUser) => (
    <>
      {user.id === currentUserId ? null : (
        <Button
          size="sm"
          variant="outline"
          disabled={setActive.isPending}
          onClick={() => void change(user, !user.is_active, true)}
        >
          {user.is_active ? t("actions.deactivate") : t("actions.activate")}
        </Button>
      )}
      {user.is_active ? (
        <Button size="sm" variant="ghost" disabled={sendTest.isPending} onClick={() => void onSendTest(user)}>
          {t("actions.sendTest")}
        </Button>
      ) : null}
    </>
  )

  const name = (user: AdminUser) => (
    <>
      {user.username}
      {user.id === currentUserId ? <span className="font-normal text-muted-foreground">{t("you")}</span> : null}
    </>
  )

  return (
    <div className="space-y-4">
      <Button asChild variant="outline">
        <Link href="/settings/invites">{t("invite")}</Link>
      </Button>
      <QueryBlock query={query} isEmpty={(rows) => rows.length === 0} empty={t("emptyTable")} loadingRows={4}>
        {(rows) => (
          <>
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th scope="col" className="py-2 pr-4 font-medium">{t("cols.username")}</th>
                  <th scope="col" className="py-2 pr-4 font-medium">{t("cols.email")}</th>
                  <th scope="col" className="py-2 pr-4 font-medium">{t("cols.flags")}</th>
                  <th scope="col" className="py-2 font-medium">{t("cols.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((user) => (
                  <tr key={user.id} className="border-b">
                    <th scope="row" className="py-2 pr-4 text-left font-medium [overflow-wrap:anywhere]">{name(user)}</th>
                    <td className="py-2 pr-4 text-muted-foreground [overflow-wrap:anywhere]">{user.email}</td>
                    <td className={user.is_active ? "py-2 pr-4" : "py-2 pr-4 text-muted-foreground"}>{status(user)}</td>
                    <td className="py-2">
                      <div className="flex flex-wrap gap-2">{actions(user)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul role="list" className="divide-y border-y md:hidden">
              {rows.map((user) => (
                <li key={user.id} className="space-y-2 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium [overflow-wrap:anywhere]">{name(user)}</p>
                      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{user.email}</p>
                    </div>
                    <p className={user.is_active ? "shrink-0 text-sm" : "shrink-0 text-sm text-muted-foreground"}>
                      {status(user)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 empty:hidden">{actions(user)}</div>
                </li>
              ))}
            </ul>
          </>
        )}
      </QueryBlock>
    </div>
  )
}
