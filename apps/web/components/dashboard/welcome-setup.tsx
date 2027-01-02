"use client"

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { applySetup, previewSetup, type SetupPreview, type SetupResult, type SetupSelection } from "@/lib/api/welcome"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"

const TEMPLATE_KEYS = ["apartment", "compact"] as const

function SetupWizard() {
  const t = useTranslations("welcome")
  const locale = useLocale()
  const token = useAccessToken()
  const describe = useApiErrorMessage()
  const qc = useQueryClient()
  const [fields, setFields] = useState<SetupSelection>({
    template: "apartment",
    language: locale === "en" ? "en" : "zh-TW",
    locations: true,
    categories: true,
    household_name: null,
  })
  const [household, setHousehold] = useState(false)
  const [name, setName] = useState("")
  const [review, setReview] = useState<{ fields: SetupSelection; preview: SetupPreview } | null>(null)
  const [result, setResult] = useState<SetupResult | null>(null)

  const preview = useMutation({
    mutationFn: (selection: SetupSelection) => previewSetup(selection, token),
    onSuccess: (snapshot, selection) => setReview({ fields: selection, preview: snapshot }),
  })
  const apply = useMutation({
    mutationFn: (selection: SetupSelection) => applySetup(selection, token),
    onSuccess: (created) => {
      setResult(created)
      for (const key of ["locations", "categories", "groups", "stats", "items", "living", "home"]) {
        void qc.invalidateQueries({ queryKey: [key] })
      }
    },
  })

  if (result) {
    return (
      <div className="space-y-3">
        <p role="status" className="text-sm">{t("setupDone", { created: result.created, reused: result.reused })}</p>
        <div className="flex flex-wrap justify-end gap-2">
          {result.household_id ? <Button variant="outline" asChild><Link href="/collaboration">{t("openHouseholds")}</Link></Button> : null}
          <Button asChild><Link href="/items/new">{t("nextAddItem")}</Link></Button>
        </div>
      </div>
    )
  }

  if (review) {
    const { lines } = review.preview
    const reused = lines.filter((line) => line.exists).length
    return (
      <div className="space-y-4">
        <p className="text-sm">{t("setupReview", { created: lines.length - reused, reused })}</p>
        <ul className="max-h-[42dvh] divide-y overflow-y-auto border-y">
          {lines.map((line) => (
            <li key={`${line.kind}:${line.path}`} className="flex flex-wrap justify-between gap-x-3 py-2 text-sm">
              <span className="min-w-0 break-words">{line.path}</span>
              <span className="shrink-0 text-muted-foreground">{t(`kind.${line.kind}`)} · {t(line.exists ? "reuse" : "create")}</span>
            </li>
          ))}
        </ul>
        {apply.isError ? <p role="alert" className="text-sm text-destructive">{describe(apply.error, t("setupError"))}</p> : null}
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={apply.isPending} onClick={() => {
            apply.reset()
            setReview(null)
          }}>{t("back")}</Button>
          <Button type="button" disabled={apply.isPending} aria-busy={apply.isPending} onClick={() => apply.mutate(review.fields)}>
            {t("confirmSetup")}
          </Button>
        </DialogFooter>
      </div>
    )
  }

  return (
    <form method="post" className="space-y-4" onSubmit={(event) => {
      event.preventDefault()
      preview.mutate({ ...fields, household_name: household ? name.trim() : null })
    }}>
      <Label className="block space-y-2">
        <span>{t("template")}</span>
        <select className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
          value={fields.template}
          onChange={(event) => setFields({ ...fields, template: event.target.value as SetupSelection["template"] })}>
          {TEMPLATE_KEYS.map((key) => <option key={key} value={key}>{t(`templates.${key}`)}</option>)}
        </select>
      </Label>
      <fieldset className="space-y-2">
        <legend className="sr-only">{t("sections")}</legend>
        <Label className="flex min-h-11 items-center gap-2">
          <Checkbox checked={fields.locations} onCheckedChange={(value) => setFields({ ...fields, locations: value === true })} />
          {t("locations")}
        </Label>
        <Label className="flex min-h-11 items-center gap-2">
          <Checkbox checked={fields.categories} onCheckedChange={(value) => setFields({ ...fields, categories: value === true })} />
          {t("categories")}
        </Label>
        <Label className="flex min-h-11 items-center gap-2">
          <Checkbox checked={household} onCheckedChange={(value) => setHousehold(value === true)} />
          {t("household")}
        </Label>
        {household ? (
          <Label className="block space-y-2">
            <span>{t("householdName")}</span>
            <Input className="h-11" value={name} maxLength={100} required onChange={(event) => setName(event.target.value)} />
          </Label>
        ) : null}
      </fieldset>
      {preview.isError ? <p className="text-sm text-destructive" role="alert">{describe(preview.error, t("setupError"))}</p> : null}
      <DialogFooter>
        <Button type="submit" disabled={preview.isPending || (!fields.locations && !fields.categories && !household) || (household && !name.trim())} aria-busy={preview.isPending}>
          {t("preview")}
        </Button>
      </DialogFooter>
    </form>
  )
}

export function WelcomeSetupButton() {
  const t = useTranslations("welcome")
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button">{t("setup")}</Button>
      </DialogTrigger>
      {open ? (
        <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
          <DialogHeader>
            <DialogTitle>{t("setup")}</DialogTitle>
            <DialogDescription>{t("setupDescription")}</DialogDescription>
          </DialogHeader>
          <SetupWizard />
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
