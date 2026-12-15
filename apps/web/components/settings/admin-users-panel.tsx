"use client"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { getApiErrorDetail } from "@/lib/api/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useAdminUsers, useSendTestNotification, useSetUserActive } from "@/lib/hooks/use-admin"

export function AdminUsersPanel() {
  const t = useTranslations()
  const query = useAdminUsers(true)
  const setActive = useSetUserActive()
  const sendTest = useSendTestNotification()
  const currentUserId = useAuthStore((s) => s.user?.id ?? "")

  const onToggle = async (userId: string, isActive: boolean) => {
    try {
      await setActive.mutateAsync({ userId, isActive: !isActive })
    } catch (e: unknown) {
      const detail = getApiErrorDetail(e) ?? ""
      if (detail.includes("self")) toast.error(t("settings.admin.errors.cannotDeactivateSelf"))
      else if (detail.includes("last admin")) toast.error(t("settings.admin.errors.cannotRemoveLastAdmin"))
      else toast.error(detail || "error")
    }
  }

  const onSendTest = async (userId: string) => {
    await sendTest.mutateAsync(userId)
    toast.success(t("settings.admin.testSent"))
  }

  const rows = query.data ?? []
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("settings.admin.emptyTable")}</p>
  }

  return (
    <div className="rounded-lg border bg-card">
      <Table className="block md:table">
        <TableHeader className="sr-only md:not-sr-only md:table-header-group">
          <TableRow>
            <TableHead>{t("settings.admin.cols.username")}</TableHead>
            <TableHead>{t("settings.admin.cols.email")}</TableHead>
            <TableHead>{t("settings.admin.cols.flags")}</TableHead>
            <TableHead className="text-right">{t("settings.admin.cols.actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="block md:table-row-group">
          {rows.map((u) => (
            <TableRow key={u.id} className="block space-y-1 p-3 md:table-row md:space-y-0 md:p-0">
              <TableCell className="block p-0 font-medium md:table-cell md:p-3">{u.username}</TableCell>
              <TableCell className="block p-0 text-muted-foreground md:table-cell md:p-3">{u.email}</TableCell>
              <TableCell className="block space-x-1 p-0 md:table-cell md:p-3">
                <Badge variant={u.is_active ? "default" : "secondary"}>
                  {u.is_active ? t("settings.admin.status.active") : t("settings.admin.status.inactive")}
                </Badge>
                {u.is_admin ? <Badge variant="outline">{t("settings.admin.status.admin")}</Badge> : null}
              </TableCell>
              <TableCell className="block space-x-2 p-0 pt-2 md:table-cell md:p-3 md:text-right">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onToggle(u.id, u.is_active)}
                  disabled={u.id === currentUserId}
                >
                  {u.is_active ? t("settings.admin.actions.deactivate") : t("settings.admin.actions.activate")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onSendTest(u.id)}>
                  {t("settings.admin.actions.sendTest")}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
