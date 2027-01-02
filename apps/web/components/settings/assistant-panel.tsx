"use client"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"

import { QueryBlock } from "@/components/common/block-state"
import { ConfirmAction } from "@/components/settings/confirm-action"
import { TextField } from "@/components/settings/form-field"
import { SettingsSection } from "@/components/settings/settings-page-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import * as api from "@/lib/api/api-tokens"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { formatDateTime } from "@/lib/format/date"

type Access = "assistant_read" | "assistant_write"

function CopyField({ id, label, hint, value }: { id: string; label: string; hint?: string; value: string }) {
  const t = useTranslations("settings.assistant")
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(t("copied", { label }))
    } catch {
      toast.error(t("copyFailed"))
    }
  }
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          readOnly
          value={value}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className="min-w-0 font-mono"
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button variant="outline" className="shrink-0" aria-label={t("copyLabel", { label })} onClick={() => void onCopy()}>
          {t("copy")}
        </Button>
      </div>
      {hint ? <p id={`${id}-hint`} className="text-sm text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

/**
 * 讓家人用自己的 AI 助理（例如 Muse）查詢與記錄。每個連接有自己的權杖，只顯示一次；
 * 中斷後立刻失效。會把哪些資料交給 AI 服務，建立之前就寫清楚。
 */
export function AssistantPanel() {
  const t = useTranslations("settings.assistant")
  const fieldError = useTranslations("errors.field")
  const locale = useLocale()
  const token = useAccessToken()
  const readOnly = useReadOnly()
  const qc = useQueryClient()
  const describe = useApiErrorMessage()
  const list = useQuery({
    queryKey: ["api-tokens"],
    queryFn: () => api.listTokens(token),
    enabled: token !== null,
    select: (rows) => rows.filter((row) => row.access !== "full"),
  })
  const refresh = () => qc.invalidateQueries({ queryKey: ["api-tokens"] })
  const create = useMutation({
    mutationFn: (body: { name: string; access: Access }) => api.createToken(body.name, token, body.access),
    onSuccess: refresh,
  })
  const remove = useMutation({ mutationFn: (id: string) => api.deleteToken(id, token), onSuccess: refresh })
  const [name, setName] = useState("Muse")
  const [nameError, setNameError] = useState<string | null>(null)
  const [access, setAccess] = useState<Access>("assistant_read")
  const [created, setCreated] = useState<{ id: string; token: string } | null>(null)

  const onCreate = async () => {
    if (create.isPending) return
    if (!name.trim()) {
      setNameError(fieldError("missing"))
      document.getElementById("assistant-name")?.focus()
      return
    }
    try {
      const made = await create.mutateAsync({ name: name.trim(), access })
      setCreated({ id: made.id, token: made.token })
    } catch (error) {
      toast.error(describe(error, t("createFailed")))
    }
  }

  const onRemove = async (row: { id: string; name: string }) => {
    try {
      await remove.mutateAsync(row.id)
      if (created?.id === row.id) setCreated(null)
      toast.success(t("removed", { name: row.name }))
    } catch (error) {
      toast.error(describe(error, t("removeFailed")))
    }
  }

  const url = typeof window === "undefined" ? "" : `${window.location.origin}/api/assistant/mcp`
  const reachable = url.startsWith("https://")
  const choices: { value: Access; label: string; hint: string }[] = [
    { value: "assistant_read", label: t("access.read"), hint: t("access.readHint") },
    ...(readOnly ? [] : [{ value: "assistant_write" as const, label: t("access.write"), hint: t("access.writeHint") }]),
  ]

  return (
    <>
      {created ? (
        <SettingsSection id="assistant-setup-title" title={t("setup.title")} description={t("setup.body")}>
          {reachable ? null : <p role="alert" className="text-sm text-destructive">{t("setup.notPublic")}</p>}
          <CopyField id="assistant-prompt" label={t("setup.prompt")} value={t("setup.promptText", { url })} />
          <CopyField
            id="assistant-token"
            label={t("setup.token")}
            hint={t("setup.tokenHint")}
            value={`Bearer ${created.token}`}
          />
          <Button variant="outline" onClick={() => setCreated(null)}>{t("setup.done")}</Button>
        </SettingsSection>
      ) : (
        <SettingsSection id="assistant-create-title" title={t("createTitle")} description={t("privacy")}>
          <form
            method="post"
            noValidate
            className="max-w-md space-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              void onCreate()
            }}
          >
            <TextField
              id="assistant-name"
              label={t("nameLabel")}
              maxLength={100}
              value={name}
              error={nameError}
              onChange={(event) => {
                setName(event.target.value)
                setNameError(null)
              }}
            />
            <div className="space-y-2">
              <p id="assistant-access-label" className="text-sm font-medium">{t("accessLabel")}</p>
              <RadioGroup
                aria-labelledby="assistant-access-label"
                value={access}
                onValueChange={(value) => setAccess(value as Access)}
              >
                {choices.map((choice) => (
                  <div key={choice.value} className="flex min-h-11 items-start gap-3 py-1">
                    <RadioGroupItem
                      value={choice.value}
                      id={`assistant-${choice.value}`}
                      aria-describedby={`assistant-${choice.value}-hint`}
                      className="mt-0.5"
                    />
                    <div className="space-y-1">
                      <Label htmlFor={`assistant-${choice.value}`}>{choice.label}</Label>
                      <p id={`assistant-${choice.value}-hint`} className="text-sm text-muted-foreground">{choice.hint}</p>
                    </div>
                  </div>
                ))}
              </RadioGroup>
            </div>
            <Button type="submit" disabled={create.isPending} aria-busy={create.isPending}>{t("create")}</Button>
          </form>
        </SettingsSection>
      )}

      <SettingsSection id="assistant-list-title" title={t("listTitle")}>
        <QueryBlock query={list} isEmpty={(rows) => rows.length === 0} empty={t("empty")}>
          {(rows) => (
            <ul role="list" className="divide-y border-y">
              {rows.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium [overflow-wrap:anywhere]">{row.name}</p>
                    <p className="text-muted-foreground">
                      {row.access === "assistant_write" && !readOnly ? t("access.write") : t("access.read")}
                    </p>
                    <p className="tabular-nums text-muted-foreground">
                      {row.last_used_at
                        ? t("lastUsed", { date: formatDateTime(row.last_used_at, locale) })
                        : t("neverUsed")}
                    </p>
                  </div>
                  <ConfirmAction
                    trigger={
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t("removeLabel", { name: row.name })}
                        disabled={remove.isPending}
                      >
                        {t("remove")}
                      </Button>
                    }
                    title={t("removeTitle", { name: row.name })}
                    body={t("removeBody")}
                    confirmLabel={t("removeConfirm")}
                    cancelLabel={t("cancel")}
                    onConfirm={() => void onRemove(row)}
                  />
                </li>
              ))}
            </ul>
          )}
        </QueryBlock>
      </SettingsSection>
    </>
  )
}
