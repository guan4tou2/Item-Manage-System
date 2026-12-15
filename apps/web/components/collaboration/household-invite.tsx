"use client"

import { useMutation } from "@tanstack/react-query"
import { useTranslations } from "next-intl"
import { useRef, useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { createGroupInvitation } from "@/lib/api/groups"
import { useAccessToken } from "@/lib/auth/use-auth"

export function HouseholdInvite({ groupId }: { groupId: string }) {
  const t = useTranslations("household")
  const tp = useTranslations("familyPlus")
  const token = useAccessToken()
  const [viewerHours, setViewerHours] = useState(0)
  const [role, setRole] = useState<"editor" | "viewer">("viewer")
  const [link, setLink] = useState("")
  const [qr, setQr] = useState("")
  const input = useRef<HTMLInputElement>(null)
  const invitation = useMutation({
    mutationFn: () => createGroupInvitation(groupId, role, token, role === "viewer" && viewerHours ? viewerHours : undefined),
    onSuccess: async (data) => {
      const url = new URL("/join", window.location.origin)
      url.hash = data.token
      setLink(url.href)
      setQr("")
      try {
        const { default: bwip } = await import("bwip-js")
        const svg = bwip.toSVG({
          bcid: "qrcode", text: url.href, scale: 4, padding: 4, backgroundcolor: "FFFFFF",
        })
        setQr(`data:image/svg+xml,${encodeURIComponent(svg)}`)
      } catch {
        toast.error(t("qrFailed"))
      }
    },
    onError: () => toast.error(t("inviteFailed")),
  })

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      toast.success(t("copied"))
    } catch {
      input.current?.focus()
      input.current?.select()
    }
  }

  return (
    <section className="space-y-3 rounded-md border p-4">
      <h2 className="text-lg font-semibold">{t("invite")}</h2>
      <p className="text-sm text-muted-foreground">{t("inviteHint")}</p>
      <div className="flex flex-wrap gap-2">
        <Select value={role} onValueChange={(value: "editor" | "viewer") => setRole(value)}>
          <SelectTrigger className="min-h-11 w-36" aria-label={t("inviteRole")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="viewer">{t("viewer")}</SelectItem>
            <SelectItem value="editor">{t("editor")}</SelectItem>
          </SelectContent>
        </Select>
        {role === "viewer" ? (
          <select aria-label={tp("viewerDuration")} value={viewerHours}
            className="min-h-11 rounded-md border border-input bg-background px-3 text-sm"
            onChange={(event) => setViewerHours(Number(event.target.value))}>
            <option value={0}>{tp("viewerUnlimited")}</option>
            {[1, 24, 168].map((hours) => <option key={hours} value={hours}>{tp("viewerHours", { hours })}</option>)}
          </select>
        ) : null}
        <Button disabled={invitation.isPending} onClick={() => invitation.mutate()}>
          {invitation.isPending ? t("loading") : t("createLink")}
        </Button>
      </div>
      {link ? (
        <>
          <Label htmlFor="household-invite-link">{t("link")}</Label>
          <div className="flex flex-wrap gap-2">
            <Input id="household-invite-link" className="min-w-0 flex-1 basis-48" readOnly value={link} ref={input} />
            <Button variant="outline" onClick={() => void copy()}>{t("copy")}</Button>
          </div>
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element -- generated locally as a data URL
            <img src={qr} width={160} height={160} alt={t("qr")} />
          ) : null}
        </>
      ) : null}
    </section>
  )
}
