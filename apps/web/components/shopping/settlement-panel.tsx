"use client"

import { useRef, useState } from "react"
import { useFormatter, useTranslations } from "next-intl"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NetworkError } from "@/lib/api/client"
import type { GroupSummary } from "@/lib/api/groups"
import { confirmPayment, createAdvance, settlementBoard, type AdvanceRead, type AdvanceWrite, type PaymentWrite, type SettlementBoard, type ShareRead } from "@/lib/api/settlement"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useAuthStore } from "@/lib/auth/auth-store"

const selectClass = "h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring"
const retryOnce = (failures: number, error: Error) => failures < 1 && error instanceof NetworkError

function cents(value: string) {
  if (!/^[0-9]{1,10}(\.[0-9]{1,2})?$/.test(value)) return null
  const [whole, fractional = ""] = value.split(".")
  return Number(whole) * 100 + Number(fractional.padEnd(2, "0"))
}

function decimal(amount: number) {
  return `${Math.trunc(amount / 100)}.${String(amount % 100).padStart(2, "0")}`
}

function SplitForm({ group, data, onClose }: { group: string; data: SettlementBoard; onClose: () => void }) {
  const t = useTranslations("settlement")
  const f = useFormatter()
  const token = useAccessToken()
  const actor = useAuthStore((state) => state.user?.id)
  const qc = useQueryClient()
  const [receiptId, setReceiptId] = useState(data.candidates[0]?.id ?? "")
  const [payer, setPayer] = useState(actor && data.members.some((member) => member.id === actor)
    ? actor : data.members[0]?.id ?? "")
  const [selected, setSelected] = useState<string[]>([])
  const [shares, setShares] = useState<Record<string, string>>({})
  const last = useRef<{ key: string; id: string } | null>(null)
  const receipt = data.candidates.find((candidate) => candidate.id === receiptId)
  const target = receipt ? (cents(receipt.amount) ?? 0) : 0
  const rows = selected.map((member_id) => ({ member_id, amount: cents(shares[member_id] ?? "") }))
  const total = rows.reduce((sum, row) => sum + (row.amount ?? 0), 0)
  const match = rows.length > 0 && rows.every((row) => (row.amount ?? 0) > 0) && total === target
  const submit = useMutation({
    mutationFn: (body: AdvanceWrite) => createAdvance(group, receiptId, body, token),
    retry: retryOnce,
    onSettled: () => qc.invalidateQueries({ queryKey: ["settlement", group] }),
    onSuccess: () => { toast.success(t("saved")); onClose() },
    onError: () => toast.error(t("saveError")),
  })

  return (
    <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault()
      if (!match || !payer || !receipt) return
      const fields = { payer_id: payer, shares: rows.map((row) => ({ member_id: row.member_id, amount: decimal(row.amount!) })) }
      const key = JSON.stringify({ receiptId, ...fields })
      const id = last.current?.key === key ? last.current.id : crypto.randomUUID()
      last.current = { key, id }
      submit.mutate({ ...fields, request_id: id })
    }}>
      <Label className="block space-y-2">
        <span>{t("receipt")}</span>
        <select className={selectClass} value={receiptId} onChange={(event) => setReceiptId(event.target.value)}>
          {data.candidates.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.item_name} · {candidate.currency} {candidate.amount} · {f.dateTime(new Date(candidate.received_at), { dateStyle: "short", timeZone: "Asia/Taipei" })}
            </option>
          ))}
        </select>
      </Label>
      <Label className="block space-y-2">
        <span>{t("payer")}</span>
        <select className={selectClass} value={payer} onChange={(event) => setPayer(event.target.value)} required>
          {data.members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
        </select>
      </Label>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">{t("participants")}</legend>
        {data.members.map((member) => (
          <div className="flex min-h-11 items-center gap-3" key={member.id}>
            <Label className="flex flex-1 items-center gap-2">
              <Checkbox checked={selected.includes(member.id)} onCheckedChange={(checked) => {
                setSelected((current) => checked ? [...current, member.id] : current.filter((id) => id !== member.id))
              }} />
              <span className="break-all">{member.name}</span>
            </Label>
            {selected.includes(member.id) ? (
              <Input className="h-11 w-32 tabular-nums" inputMode="decimal" required
                aria-label={t("shareAmount", { name: member.name })} value={shares[member.id] ?? ""}
                onChange={(event) => setShares((current) => ({ ...current, [member.id]: event.target.value }))} />
            ) : null}
          </div>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span role="status" className="text-sm tabular-nums">{t("splitTotal", {
          total: decimal(total), expected: decimal(target), currency: receipt?.currency ?? "",
        })}</span>
        <Button type="button" variant="outline" disabled={selected.length === 0 || target < selected.length} onClick={() => {
          const base = Math.floor(target / selected.length)
          const remainder = target % selected.length
          setShares(Object.fromEntries(selected.map((member, index) => [member, decimal(base + Number(index < remainder))])))
        }}>{t("splitEvenly")}</Button>
      </div>
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={submit.isPending}>{t("close")}</Button>
        <Button type="submit" disabled={!match || !payer || submit.isPending}>{t("create")}</Button>
      </DialogFooter>
    </form>
  )
}

function ConfirmForm({ group, advance, share, onClose }: {
  group: string
  advance: AdvanceRead
  share: ShareRead
  onClose: () => void
}) {
  const t = useTranslations("settlement")
  const token = useAccessToken()
  const qc = useQueryClient()
  const reverse = share.outstanding.startsWith("-")
  const max = cents(share.outstanding.replace(/^-/, "")) ?? 0
  const [amount, setAmount] = useState(decimal(max))
  const last = useRef<{ amount: string; request_id: string } | null>(null)
  const value = cents(amount)
  const write = useMutation({
    mutationFn: (body: PaymentWrite) => confirmPayment(group, advance.id, share.id, body, token),
    retry: retryOnce,
    onSettled: () => qc.invalidateQueries({ queryKey: ["settlement", group] }),
    onSuccess: () => { toast.success(t("paid")); onClose() },
    onError: () => toast.error(t("paymentError")),
  })
  return (
    <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault()
      if (!value || value > max) return
      const signed = `${reverse ? "-" : ""}${decimal(value)}`
      const body = { amount: signed, request_id: last.current?.amount === signed ? last.current.request_id : crypto.randomUUID() }
      last.current = body
      write.mutate(body)
    }}>
      <Label className="block space-y-2">
        <span>{t("paymentAmount", { currency: advance.receipt.currency })}</span>
        <Input className="h-11 tabular-nums" inputMode="decimal" value={amount} required
          onChange={(event) => setAmount(event.target.value)} />
      </Label>
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={write.isPending}>{t("close")}</Button>
        <Button type="submit" disabled={!value || value > max || write.isPending}>{t("recordPayment")}</Button>
      </DialogFooter>
    </form>
  )
}

export function SettlementPanel({ groups, scope }: { groups: GroupSummary[]; scope: string }) {
  const t = useTranslations("settlement")
  const f = useFormatter()
  const token = useAccessToken()
  const actor = useAuthStore((state) => state.user?.id)
  const [opened, setOpened] = useState(false)
  const [selection, setSelection] = useState<string>()
  const group = groups.find((row) => row.id === scope)?.id ?? groups.find((row) => row.id === selection)?.id ?? groups[0]?.id
  const [modal, setModal] = useState<"create" | { advance: AdvanceRead; share: ShareRead } | null>(null)
  const board = useQuery({
    queryKey: ["settlement", group, actor],
    queryFn: () => settlementBoard(group!, token),
    enabled: opened && !!group && !!actor && token !== null,
  })
  if (!group || scope === "personal") return null

  const money = (value: string, currency: string) => f.number(Number(value), {
    style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
  })
  return (
    <Card className="rounded-none border-0 bg-transparent px-4 py-1 has-[details[open]]:pb-4">
      <details className="group/panel" onToggle={(event) => setOpened(event.currentTarget.open)}>
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-medium text-foreground hover:text-primary after:text-muted-foreground after:content-['＋'] group-open/panel:after:content-['−']">{t("title")}</summary>
        <div className="space-y-4">
          {scope === "all" ? (
            <Label className="block space-y-2">
              <span>{t("household")}</span>
              <select className={selectClass} value={group} onChange={(event) => setSelection(event.target.value)}>
                {groups.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select>
            </Label>
          ) : null}
          {board.isPending ? <p className="text-sm text-muted-foreground">{t("loading")}</p> : null}
          {board.isError ? (
            <div role="alert" className="space-y-2">
              <p className="text-sm">{t("loadError")}</p>
              <Button variant="outline" onClick={() => void board.refetch()}>{t("retry")}</Button>
            </div>
          ) : null}
          {board.data?.can_create && board.data.candidates.length ? (
            <Button type="button" onClick={() => setModal("create")}>{t("create")}</Button>
          ) : null}
          {board.data && board.data.advances.length === 0 ? <p className="text-sm text-muted-foreground">{t("empty")}</p> : null}
          {board.data?.advances.map((advance) => (
            <article className="space-y-3 rounded-md border p-3" key={advance.id}>
              <header className="space-y-1">
                <h3 className="break-words text-sm font-semibold">{advance.receipt.item_name}</h3>
                <p className="text-sm text-muted-foreground tabular-nums">
                  {t("paidBy", { name: advance.payer_name, amount: money(advance.receipt.amount, advance.receipt.currency) })}
                  {Number(advance.refunded) > 0 ? ` · ${t("refunded", { amount: money(advance.refunded, advance.receipt.currency) })}` : ""}
                </p>
              </header>
              <ul className="divide-y">
                {advance.shares.map((share) => {
                  const balance = Number(share.outstanding)
                  return (
                    <li className="py-2 text-sm" key={share.id}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-medium">{share.member_name}</p>
                          <p className="text-muted-foreground tabular-nums">
                            {t("share", { amount: money(share.amount, advance.receipt.currency) })} · {share.is_payer
                              ? t("ownShare")
                              : balance === 0 ? t("settled") : t(balance > 0 ? "due" : "returnDue", {
                                amount: money(share.outstanding.replace(/^-/, ""), advance.receipt.currency),
                              })}
                          </p>
                        </div>
                        {share.can_confirm ? (
                          <Button type="button" variant="outline" onClick={() => setModal({ advance, share })}>{t("recordPayment")}</Button>
                        ) : null}
                      </div>
                      {share.payments.length ? (
                        <details className="mt-2">
                          <summary className="min-h-11 cursor-pointer text-muted-foreground">{t("payments")}</summary>
                          <ol className="space-y-1">
                            {share.payments.map((payment) => (
                              <li key={payment.id} className="tabular-nums">
                                {payment.actor_name} · {money(String(payment.amount), advance.receipt.currency)} · {f.dateTime(new Date(payment.created_at), { dateStyle: "short", timeZone: "Asia/Taipei" })}
                              </li>
                            ))}
                          </ol>
                        </details>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            </article>
          ))}
        </div>
      </details>
      <Dialog open={modal !== null} onOpenChange={(open) => { if (!open) setModal(null) }}>
        {modal ? (
          <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
            <DialogHeader>
              <DialogTitle>{t(modal === "create" ? "create" : "recordPayment")}</DialogTitle>
              <DialogDescription>
                {modal === "create" ? t("splitHelp") : t(modal.share.outstanding.startsWith("-") ? "reverseHelp" : "confirmHelp", {
                  payer: modal.advance.payer_name, member: modal.share.member_name,
                })}
              </DialogDescription>
            </DialogHeader>
            {modal === "create" && board.data ? <SplitForm group={group} data={board.data} onClose={() => setModal(null)} /> : null}
            {modal !== "create" ? <ConfirmForm group={group} {...modal} onClose={() => setModal(null)} /> : null}
          </DialogContent>
        ) : null}
      </Dialog>
    </Card>
  )
}
