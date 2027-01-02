"use client"

import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useId, useState } from "react"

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
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useCreateGroup } from "@/lib/hooks/use-groups"

/** 建立家庭群組：只問名稱，建立後直接進到群組頁邀請家人。 */
export function NewGroupDialog() {
  const t = useTranslations()
  const router = useRouter()
  const describe = useApiErrorMessage()
  const fieldId = useId()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [error, setError] = useState<string | null>(null)
  const create = useCreateGroup()

  const submit = async () => {
    const trimmed = name.trim()
    if (!trimmed) {
      setError(t("errors.field.missing"))
      return
    }
    setError(null)
    try {
      const group = await create.mutateAsync({ name: trimmed })
      setOpen(false)
      setName("")
      router.push(`/collaboration/groups/${group.id}` as never)
    } catch (err) {
      setError(describe(err, t("collab.groups.createFailed")))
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
        <Button size="sm">{t("collab.groups.new")}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("collab.groups.new")}</DialogTitle>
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
            <Label htmlFor={fieldId}>{t("collab.groups.nameLabel")}</Label>
            <Input
              id={fieldId}
              value={name}
              maxLength={100}
              autoFocus
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${fieldId}-error` : undefined}
              onChange={(event) => {
                setName(event.target.value)
                if (error) setError(null)
              }}
            />
            {error ? (
              <p id={`${fieldId}-error`} role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t("collab.cancel")}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {t("collab.groups.new")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
