"use client"

import { useTranslations } from "next-intl"
import { useId, useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { GroupAssignableRole } from "@/lib/api/groups"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAddGroupMember } from "@/lib/hooks/use-groups"

const ASSIGNABLE_ROLES: GroupAssignableRole[] = ["admin", "editor", "viewer"]

/** 對方已有帳號時，用使用者名稱直接加入家庭群組。 */
export function AddMemberDialog({ groupId }: { groupId: string }) {
  const t = useTranslations()
  const describe = useApiErrorMessage()
  const baseId = useId()
  const [open, setOpen] = useState(false)
  const [username, setUsername] = useState("")
  const [role, setRole] = useState<GroupAssignableRole>("editor")
  const [error, setError] = useState<string | null>(null)
  const add = useAddGroupMember(groupId)

  const submit = async () => {
    const name = username.trim()
    if (!name) {
      setError(t("errors.field.missing"))
      return
    }
    setError(null)
    try {
      await add.mutateAsync({ username: name, role })
      toast.success(t("collab.members.added", { username: name }))
      setOpen(false)
      setUsername("")
      setRole("editor")
    } catch (err) {
      setError(describe(err, t("collab.members.addFailed")))
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setError(null)
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">{t("collab.members.addByUsername")}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("collab.members.addByUsername")}</DialogTitle>
        </DialogHeader>
        <form method="post"
          className="space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={`${baseId}-username`}>{t("collab.members.username")}</Label>
            <Input
              id={`${baseId}-username`}
              value={username}
              autoFocus
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${baseId}-error` : undefined}
              onChange={(event) => {
                setUsername(event.target.value)
                if (error) setError(null)
              }}
            />
            {error ? (
              <p id={`${baseId}-error`} role="alert" className="text-sm text-destructive">{error}</p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${baseId}-role`}>{t("collab.members.role")}</Label>
            <Select value={role} onValueChange={(value) => setRole(value as GroupAssignableRole)}>
              <SelectTrigger id={`${baseId}-role`} className="min-h-11 w-full sm:w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ASSIGNABLE_ROLES.map((value) => (
                  <SelectItem key={value} value={value}>{t(`collab.roles.${value}`)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">{t(`collab.roles.can.${role}`)}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t("collab.cancel")}
            </Button>
            <Button type="submit" disabled={add.isPending}>{t("collab.members.add")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
