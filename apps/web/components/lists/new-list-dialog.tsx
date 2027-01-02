"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import type { ListKind } from "@/lib/api/lists"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useCreateList } from "@/lib/hooks/use-lists"

const KINDS: ListKind[] = ["travel", "shopping", "collection", "generic"]

/** 新增清單：名稱是唯一必填，按 Enter 就建立並進到清單。 */
export function NewListDialog({ label }: { label?: string } = {}) {
  const t = useTranslations()
  const router = useRouter()
  const explain = useApiErrorMessage()
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<ListKind>("generic")
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const create = useCreateList()

  const submit = () => {
    if (!title.trim() || create.isPending) return
    create.mutate(
      { kind, title: title.trim(), description: description.trim() || undefined },
      {
        onSuccess: (created) => {
          setOpen(false)
          setTitle("")
          setDescription("")
          setKind("generic")
          router.push(`/lists/${created.id}` as never)
        },
      },
    )
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>{label ?? t("lists.actions.newList")}</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="w-[calc(100%-2rem)] rounded-lg">
        <DialogHeader>
          <DialogTitle>{t("lists.actions.newList")}</DialogTitle>
        </DialogHeader>
        <form method="post"
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="new-list-title">{t("lists.new.titleLabel")}</Label>
            <Input
              id="new-list-title"
              className="h-11"
              maxLength={200}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              autoFocus
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-list-kind">{t("lists.new.kindLabel")}</Label>
            <Select value={kind} onValueChange={(value) => setKind(value as ListKind)}>
              <SelectTrigger id="new-list-kind" className="min-h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KINDS.map((value) => (
                  <SelectItem key={value} value={value} className="min-h-11">
                    {t(`lists.kind.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-list-description">{t("lists.new.descriptionPlaceholder")}</Label>
            <Textarea
              id="new-list-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={2}
            />
          </div>
          {create.isError ? (
            <p role="alert" className="text-sm text-destructive">{explain(create.error)}</p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t("lists.new.cancel")}
            </Button>
            <Button type="submit" disabled={!title.trim() || create.isPending}>
              {t("lists.new.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
