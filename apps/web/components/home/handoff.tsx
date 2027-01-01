"use client"

import type { components } from "@ims/api-types"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { useRef, useState, type FormEvent } from "react"
import { toast } from "sonner"

import { BlockError, BlockLoading } from "@/components/common/block-state"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { apiFetch, getApiErrorDetail } from "@/lib/api/client"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useAuthStore } from "@/lib/auth/auth-store"
import { formatDateTime } from "@/lib/format/date"
import { useGroup } from "@/lib/hooks/use-groups"

type CreateBody = components["schemas"]["HandoffCreate"]
type HandoffKind = CreateBody["kind"]
type HandoffAction = components["schemas"]["HandoffChange"]["action"]
type Task = components["schemas"]["HandoffRead"]
type Overview = components["schemas"]["HandoffOverview"]
type ItemOverview = components["schemas"]["HandoffItemRead"]

function useHandoffChanges() {
  const token = useAccessToken()
  const client = useQueryClient()
  const t = useTranslations("handoff")
  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ["handoff"] })
    void client.invalidateQueries({ queryKey: ["items"] })
    void client.invalidateQueries({ queryKey: ["inventory"] })
    void client.invalidateQueries({ queryKey: ["home"] })
    void client.invalidateQueries({ queryKey: ["living"] })
  }
  const error = (cause: unknown) => {
    const detail = getApiErrorDetail(cause)
    toast.error(t(
      detail === "handoff_insufficient_stock" || detail === "quantity_reserved_by_handoff" ? "shortage"
        : detail === "handoff_inactive" ? "inactive" : "saveFailed"
    ))
    invalidate()
  }
  const create = useMutation({
    mutationFn: ({ id, body }: { id: string; body: CreateBody }) =>
      apiFetch(`/handoff/items/${id}`, { method: "POST", accessToken: token, body: JSON.stringify(body) }),
    onSuccess: () => {
      toast.success(t("saved"))
      invalidate()
    },
    onError: error,
  })
  const change = useMutation({
    mutationFn: ({ task, action, note }: { task: Task; action: HandoffAction; note?: string }) =>
      apiFetch(`/handoff/items/${task.item_id}/${task.id}`, {
        method: "PATCH", accessToken: token, body: JSON.stringify({ action, note }),
      }),
    onSuccess: () => {
      toast.success(t("saved"))
      invalidate()
    },
    onError: error,
  })
  return { create, change }
}

function TaskCard({ task, showItem }: { task: Task; showItem: boolean }) {
  const t = useTranslations("handoff")
  const locale = useLocale()
  const { change } = useHandoffChanges()
  const [action, setAction] = useState<HandoffAction | null>(null)
  const [note, setNote] = useState("")

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!action) return
    change.mutate({ task, action, note: note.trim() || undefined }, { onSuccess: () => setAction(null) })
  }

  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="min-w-0 break-words font-medium">
          {showItem ? (
            <><Link href={`/items/${task.item_id}`} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">{task.item_name}</Link>{" · "}</>
          ) : null}
          {t(`kind.${task.kind}`)}
        </p>
        <span className={task.status === "open" || task.status === "reported" ? "shrink-0 text-sm font-medium" : "shrink-0 text-sm text-muted-foreground"}>{t(`status.${task.status}`)}</span>
      </div>
      <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
        {task.assignee_name ? <div><dt className="inline">{t("assignee")} </dt><dd className="inline text-foreground">{task.assignee_name}</dd></div> : null}
        {task.creator_name ? <div><dt className="inline">{t("creator")} </dt><dd className="inline text-foreground">{task.creator_name}</dd></div> : null}
        {task.reported_by_name ? <div><dt className="inline">{t("reporter")} </dt><dd className="inline text-foreground">{task.reported_by_name}</dd></div> : null}
        {task.location_name ? <div><dt className="inline">{t("destination")} </dt><dd className="inline text-foreground">{task.location_name}</dd></div> : null}
        {task.quantity !== null ? <div><dt className="inline">{t("held")} </dt><dd className="inline tabular-nums text-foreground">{task.quantity}</dd></div> : null}
        {task.expires_at && task.status === "open" ? <div><dt className="inline">{t("ends")} </dt><dd className="inline tabular-nums text-foreground">{formatDateTime(task.expires_at, locale)}</dd></div> : null}
      </dl>
      {task.note ? <p className="whitespace-pre-wrap break-words text-sm">{task.note}</p> : null}
      {task.report_note ? <p className="whitespace-pre-wrap break-words border-l-2 pl-2 text-sm">{task.report_note}</p> : null}
      {task.actions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {task.actions.map((option) => (
            <Button key={option} variant={option === "cancel" ? "ghost" : "outline"} type="button"
              onClick={() => { setNote(""); setAction(option) }}>
              {t(`action.${option}`)}
            </Button>
          ))}
        </div>
      ) : null}
      <Dialog open={action !== null} onOpenChange={(open) => { if (!open && !change.isPending) setAction(null) }}>
        {action ? (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t(`action.${action}`)}</DialogTitle>
              <DialogDescription>{t(`confirm.${action}`, { item: task.item_name })}</DialogDescription>
            </DialogHeader>
            <form onSubmit={submit} className="space-y-3">
              {action === "report" ? (
                <Label className="block space-y-2">
                  <span>{task.kind === "find" ? t("foundAt") : t("reportNote")}</span>
                  <Textarea value={note} maxLength={240} required={task.kind === "find"} onChange={(event) => setNote(event.target.value)} />
                </Label>
              ) : null}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setAction(null)} disabled={change.isPending}>{t("close")}</Button>
                <Button disabled={change.isPending || (action === "report" && task.kind === "find" && !note.trim())}>{t(`action.${action}`)}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        ) : null}
      </Dialog>
    </li>
  )
}

function HandoffActivity({ data, showItem }: { data: Overview; showItem: boolean }) {
  const t = useTranslations("handoff")
  const locale = useLocale()
  const history = [
    ...data.history.map((task) => ({ type: "task" as const, at: task.updated_at, task })),
    ...data.movements.map((movement) => ({ type: "movement" as const, at: movement.at, movement })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 15)
  return (
    <div className="space-y-2">
      {data.work.length ? (
        <ul className="divide-y border-y">
          {data.work.map((task) => <TaskCard key={task.id} task={task} showItem={showItem} />)}
        </ul>
      ) : <p className="py-2 text-sm text-muted-foreground">{t("noWork")}</p>}
      {history.length ? (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm">{t("recent")}</summary>
          <ul className="divide-y border-y">
            {history.map((entry) => entry.type === "task" ? (
              <TaskCard key={entry.task.id} task={entry.task} showItem={showItem} />
            ) : (
              <li key={entry.movement.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3 text-sm">
                <p className="break-words">
                  {showItem ? <><Link href={`/items/${entry.movement.item_id}`} className="inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline">{entry.movement.item_name}</Link>{" · "}</> : null}
                  {t(`movement.${entry.movement.kind}`, { count: entry.movement.quantity })}
                  {entry.movement.actor_name ? ` · ${entry.movement.actor_name}` : null}
                </p>
                <time className="tabular-nums text-muted-foreground" dateTime={entry.at}>
                  {formatDateTime(entry.at, locale)}
                </time>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  )
}

export function HandoffPanel() {
  const t = useTranslations("handoff")
  const token = useAccessToken()
  const query = useQuery({
    queryKey: ["handoff", "overview"], enabled: Boolean(token), refetchInterval: 30_000,
    queryFn: async (): Promise<Overview> => (await apiFetch("/handoff", { accessToken: token })).json(),
  })
  return (
    <section className="min-w-0 space-y-2" aria-label={t("center")}>
      <h2 className="flex min-h-11 items-center text-base font-semibold">{t("center")}</h2>
      {query.data ? (
        <HandoffActivity data={query.data} showItem />
      ) : query.isError ? (
        <BlockError error={query.error} retrying={query.isFetching} onRetry={() => void query.refetch()} />
      ) : (
        <BlockLoading rows={2} />
      )}
    </section>
  )
}

export function ItemHandoff({ id }: { id: string }) {
  const t = useTranslations("handoff")
  const token = useAccessToken()
  const currentUser = useAuthStore((state) => state.user?.id)
  const [kind, setKind] = useState<HandoffKind | null>(null)
  const [quantity, setQuantity] = useState("1")
  const [hours, setHours] = useState("24")
  const [note, setNote] = useState("")
  const [assignee, setAssignee] = useState("")
  const request = useRef<{ key: string; id: string } | null>(null)
  const { create } = useHandoffChanges()
  const query = useQuery({
    queryKey: ["handoff", "item", id], enabled: Boolean(token && id), refetchInterval: 30_000,
    queryFn: async (): Promise<ItemOverview> => (await apiFetch(`/handoff/items/${id}`, { accessToken: token })).json(),
  })
  const data = query.data
  const group = useGroup(kind === "child_return" ? data?.household_id ?? null : null)
  const members = (group.data?.members ?? []).filter((member) => member.user_id !== currentUser)

  function open(choice: HandoffKind) {
    setQuantity("1")
    setHours("24")
    setNote("")
    setAssignee("")
    request.current = null
    setKind(choice)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!kind) return
    const body = {
      kind, note: note.trim() || undefined,
      ...(kind === "reserve" && { quantity: Number(quantity), hours: Number(hours) }),
      ...(kind === "child_return" && { assignee_id: assignee }),
    }
    const key = JSON.stringify(body)
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() }
    create.mutate({ id, body: { ...body, request_id: request.current.id } }, {
      onSuccess: () => setKind(null),
    })
  }

  return (
    <section className="space-y-3 rounded-lg border bg-card p-4">
      <h2 className="text-base font-semibold">{t("center")}</h2>
      {data ? null : query.isError ? (
        <BlockError error={query.error} retrying={query.isFetching} onRetry={() => void query.refetch()} />
      ) : (
        <BlockLoading rows={2} />
      )}
      {data ? (
        <>
          <p className="tabular-nums text-sm text-muted-foreground">{t("availability", { available: data.available, held: data.reserved })}</p>
          <div className="flex flex-wrap gap-2">
            {data.can_reserve ? (
              <>
                <Button type="button" variant="outline" disabled={!data.available} onClick={() => open("reserve")}>{t("make.reserve")}</Button>
                <Button type="button" variant="outline" onClick={() => open("return")}>{t("make.return")}</Button>
              </>
            ) : null}
            <Button type="button" variant="outline" onClick={() => open("find")}>{t("make.find")}</Button>
            {data.can_assign_child ? <Button variant="outline" type="button" onClick={() => open("child_return")}>{t("make.child_return")}</Button> : null}
          </div>
          <HandoffActivity data={data} showItem={false} />
        </>
      ) : null}
      <Dialog open={kind !== null} onOpenChange={(open) => { if (!open && !create.isPending) setKind(null) }}>
        {kind ? (
          <DialogContent>
            <DialogHeader><DialogTitle>{t(`make.${kind}`)}</DialogTitle><DialogDescription>{t(`about.${kind}`)}</DialogDescription></DialogHeader>
            <form className="space-y-3" onSubmit={submit}>
              {kind === "reserve" ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Label className="block space-y-2"><span>{t("quantity")}</span>
                    <Input type="number" inputMode="numeric" min={1} max={data?.available} value={quantity}
                      onChange={(event) => setQuantity(event.target.value)} required />
                  </Label>
                  <Label className="block space-y-2"><span>{t("duration")}</span>
                    <select className="block h-11 w-full rounded-md border border-input bg-background px-3" value={hours}
                      onChange={(event) => setHours(event.target.value)}>
                      {[1, 4, 24, 72, 168].map((value) => <option key={value} value={value}>{t("hours", { count: value })}</option>)}
                    </select>
                  </Label>
                </div>
              ) : null}
              {kind === "child_return" ? (
                <Label className="block space-y-2"><span>{t("assignee")}</span>
                  <select className="block h-11 w-full rounded-md border border-input bg-background px-3"
                    required value={assignee} onChange={(event) => setAssignee(event.target.value)}>
                    <option value="">{t("chooseAssignee")}</option>
                    {members.map((member) => <option key={member.user_id} value={member.user_id}>{member.username}</option>)}
                  </select>
                </Label>
              ) : null}
              <Label className="block space-y-2"><span>{t("note")}</span>
                <Textarea maxLength={240} value={note} onChange={(event) => setNote(event.target.value)} />
              </Label>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setKind(null)} disabled={create.isPending}>{t("close")}</Button>
                <Button disabled={create.isPending || (kind === "child_return" && !assignee)}>{t("save")}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  )
}
