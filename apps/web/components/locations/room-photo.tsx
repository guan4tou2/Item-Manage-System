"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

import { AiMark } from "@/components/ai/ai-mark"
import { showAiEntry } from "@/components/ai/ai-availability"
import { useAiStatus } from "@/components/ai/use-ai-status"
import { BackLink } from "@/components/common/back-link"
import { BlockLoading } from "@/components/common/block-state"
import { PageFrame, PageHeading } from "@/components/common/page-frame"
import { errorDetail, ShareScopeField, sharingError } from "@/components/taxonomy/sharing"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ApiError } from "@/lib/api/client"
import { uploadImage } from "@/lib/api/images"
import { applyRoomPhoto, detectRoomPhoto, type RoomPhotoApply } from "@/lib/api/room-photo"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useUploadErrorMessage } from "@/lib/api/use-upload-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { useHouseholdSharing } from "@/lib/hooks/use-household-sharing"
import { useLocationTree } from "@/lib/hooks/use-locations"
import type { PlanRegion } from "@/lib/locations/floor-plan"
import { childrenOf, flattenTree } from "@/lib/locations/tree"

import { PhotoRegions, type PhotoPlace } from "./photo-regions"

/** 還沒有框的位置，從照片中間的這個框開始調整。 */
const START_REGION: PlanRegion = { x: 0.35, y: 0.35, w: 0.3, h: 0.3 }
const MAX_PLACES = 40
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** 拍照建立房間：照片 → AI 建議收納位置 → 修改名稱與框 → 一次建立。沒有 AI 時自己標。 */
export function RoomPhoto({ initialRoomId }: { initialRoomId: number | null }) {
  const t = useTranslations("locations.photo")
  const all = useTranslations()
  const router = useRouter()
  const queryClient = useQueryClient()
  const token = useAccessToken()
  const readOnly = useReadOnly()
  const ai = useAiStatus()
  const aiReady = showAiEntry(ai)
  const sharing = useHouseholdSharing()
  const describe = useApiErrorMessage()
  const uploadRejected = useUploadErrorMessage()
  const tree = useLocationTree()
  const flat = useMemo(() => flattenTree(tree.data ?? []), [tree.data])

  const [imageId, setImageId] = useState<string | null>(null)
  const [roomId, setRoomId] = useState<number | null>(initialRoomId)
  const [name, setName] = useState("")
  const [household, setHousehold] = useState<string | null | undefined>(undefined)
  const [places, setPlaces] = useState<PhotoPlace[]>([])
  const [suggested, setSuggested] = useState(false)
  const [marking, setMarking] = useState<number | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [errors, setErrors] = useState<{ name?: string; places: Record<number, string>; form?: string }>({ places: {} })
  const nextKey = useRef(1)
  const wantsAi = useRef(true)
  const fileInput = useRef<HTMLInputElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const saved = useRef(false)

  const room = roomId === null ? null : (flat.find((node) => node.id === roomId && node.can_edit !== false) ?? null)
  const existing = useMemo(() => (room ? childrenOf(flat, room.id) : []), [flat, room])
  const replacing = room ? (tree.data ? hasPlan(tree.data, room.id) : false) : false
  // 同名的房間很可能就是這一間：提供加進去的選擇，不要默默多一個廚房。
  const namesake = room || !name.trim() ? null : (flat.find((n) => same(n.name, name) && n.can_edit !== false) ?? null)
  const shareWith = household === undefined ? sharing.defaultShare : household

  const detect = useMutation({
    mutationFn: (id: string) => detectRoomPhoto(id, token),
    onSuccess: (result) => {
      // 辨識期間自己加的位置留著，同名的不重複加。
      const found = result.places.map((place) => ({
        key: nextKey.current++,
        name: place.name,
        region: place.plan_region ?? null,
      }))
      setPlaces((current) =>
        [...current, ...found.filter((place) => !current.some((mine) => same(mine.name, place.name)))].slice(0, MAX_PLACES),
      )
      setName((current) => current || (result.room ?? ""))
      setSuggested(result.places.length > 0)
      setNotice(result.places.length > 0 ? null : t("nothingFound"))
    },
    onError: (error) => setNotice(error instanceof ApiError && error.status === 429 ? t("quota") : t("detectFailed")),
  })

  const upload = useMutation({
    mutationFn: (file: File) => uploadImage(file, token),
    onSuccess: (image) => {
      setImageId(image.id)
      setPlaces([])
      setSuggested(false)
      setMarking(null)
      setErrors({ places: {} })
      setNotice(null)
      if (wantsAi.current) detect.mutate(image.id)
    },
    onError: (error) => setNotice(uploadRejected(error) ?? describe(error, t("uploadFailed"))),
  })

  const apply = useMutation({
    mutationFn: (body: RoomPhotoApply) => applyRoomPhoto(body, token),
    onSuccess: async (result) => {
      saved.current = true
      await queryClient.invalidateQueries({ queryKey: ["locations"] })
      toast.success(t(room ? "updated" : "created", { name: result.name, created: result.created, reused: result.updated }))
      router.push(`/locations/${result.location_id}/plan`)
    },
    onError: (error) => {
      const { code } = errorDetail(error)
      if (code === "duplicate_name") {
        setErrors({ places: {}, name: t("duplicateRoom", { name: name.trim() }) })
        nameInput.current?.focus()
        void tree.refetch()
        return
      }
      setErrors({ places: {}, form: sharingError(all, error) ?? describe(error, t("saveFailed")) })
    },
  })

  // 照片已經上傳、還沒建立：重新整理或關閉分頁前先問一次。
  useEffect(() => {
    if (imageId === null) return
    const warn = (event: BeforeUnloadEvent) => {
      if (saved.current) return
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [imageId])

  const choose = (withAi: boolean) => {
    wantsAi.current = withAi
    fileInput.current?.click()
  }
  const change = (key: number, patch: Partial<PhotoPlace>) =>
    setPlaces((current) => current.map((place) => (place.key === key ? { ...place, ...patch } : place)))
  const focusPlace = (key: number, what: "input" | "button" = "input") =>
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-place="${key}"] ${what}`)?.focus())
  const startMarking = (place: PhotoPlace) => {
    if (!place.region) change(place.key, { region: START_REGION })
    setMarking(place.key)
  }
  const stopMarking = () => {
    if (marking !== null) focusPlace(marking, "button")
    setMarking(null)
  }
  const addPlace = () => {
    const key = nextKey.current++
    setPlaces((current) => [...current, { key, name: "", region: null }])
    focusPlace(key)
  }
  const removePlace = (key: number) => {
    const index = places.findIndex((place) => place.key === key)
    const neighbour = places[index + 1] ?? places[index - 1]
    setPlaces((current) => current.filter((place) => place.key !== key))
    if (marking === key) setMarking(null)
    if (neighbour) focusPlace(neighbour.key)
  }

  const submit = () => {
    if (!imageId || apply.isPending) return
    const found: typeof errors = { places: {} }
    if (!room && !name.trim()) found.name = t("nameRequired")
    places.forEach((place, index) => {
      if (!place.name.trim()) found.places[place.key] = t("placeNameRequired")
      else if (places.slice(0, index).some((other) => same(other.name, place.name)))
        found.places[place.key] = t("placeNameDuplicate")
    })
    setErrors(found)
    if (found.name) return void nameInput.current?.focus()
    const first = places.find((place) => found.places[place.key])
    if (first) return focusPlace(first.key)
    apply.mutate({
      image_id: imageId,
      ...(room ? { location_id: room.id } : { name: name.trim(), household_id: shareWith }),
      places: places.map((place) => ({ name: place.name.trim(), plan_region: place.region })),
    })
  }

  const markingPlace = places.find((place) => place.key === marking)
  const back = <BackLink href={room ? `/locations?at=${room.id}` : "/locations"}>{all("nav.locations")}</BackLink>

  if (readOnly) {
    return (
      <PageFrame width="reading">
        {back}
        <PageHeading title={t("title")} description={t("readOnly")} />
      </PageFrame>
    )
  }

  return (
    <PageFrame>
      {back}
      <PageHeading title={t("title")} description={imageId ? undefined : t("intro")}>
        {imageId ? (
          <Button
            type="button"
            variant="outline"
            disabled={upload.isPending || detect.isPending || apply.isPending}
            onClick={() => choose(wantsAi.current)}
          >
            {t("otherPhoto")}
          </Button>
        ) : null}
      </PageHeading>

      <input
        ref={fileInput}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        data-testid="room-photo-file"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) upload.mutate(file)
          event.target.value = ""
        }}
      />

      {notice && (
        <div role="alert" className="flex max-w-measure flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <p>{notice}</p>
          {detect.isError && imageId ? (
            <Button type="button" size="sm" variant="outline" disabled={detect.isPending} onClick={() => detect.mutate(imageId)}>
              {t("detectAgain")}
            </Button>
          ) : null}
        </div>
      )}

      {imageId === null ? (
        ai.isPending ? (
          <BlockLoading rows={2} />
        ) : (
          <div className="max-w-measure space-y-3">
            <div className="flex flex-wrap gap-2">
              {aiReady ? (
                <>
                  <Button type="button" disabled={upload.isPending} onClick={() => choose(true)}>
                    {upload.isPending ? t("uploading") : t("choose")}
                  </Button>
                  <Button type="button" variant="outline" disabled={upload.isPending} onClick={() => choose(false)}>
                    {t("chooseManual")}
                  </Button>
                </>
              ) : (
                <Button type="button" disabled={upload.isPending} onClick={() => choose(false)}>
                  {upload.isPending ? t("uploading") : t("chooseOnly")}
                </Button>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              {aiReady ? t("privacy", { provider: ai.provider ?? t("providerUnknown") }) : t("noAi")}
            </p>
          </div>
        )
      ) : (
        <form
          method="post"
          noValidate
          className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <div className="min-w-0 space-y-2 lg:sticky lg:top-24">
            {markingPlace ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p role="status" className="min-w-0 flex-1 text-sm">
                  {t("marking", { name: markingPlace.name.trim() || t("unnamed") })}
                  <span className="hidden text-muted-foreground pointer-fine:inline"> {t("markingKeys")}</span>
                </p>
                <Button type="button" size="sm" onClick={stopMarking}>
                  {t("markingDone")}
                </Button>
              </div>
            ) : null}
            <PhotoRegions
              imageId={imageId}
              alt={t("imageAlt")}
              places={places}
              marking={marking}
              onPick={(key) => focusPlace(key)}
              onChange={(key, region) => change(key, { region })}
              onMarked={stopMarking}
            />
          </div>

          <div className="min-w-0 space-y-6">
            {room ? (
              <div className="space-y-1 text-sm">
                <p className="break-words">{t("addingTo", { path: room.path })}</p>
                {replacing ? <p className="text-muted-foreground">{t("replacesPlan")}</p> : null}
                <Button type="button" variant="link" className="h-auto min-h-11 px-0" onClick={() => setRoomId(null)}>
                  {t("makeNew")}
                </Button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="room-name">{t("roomName")}</Label>
                <Input
                  ref={nameInput}
                  id="room-name"
                  value={name}
                  maxLength={50}
                  autoComplete="off"
                  aria-invalid={errors.name ? true : undefined}
                  aria-describedby={errors.name || namesake ? "room-name-note" : undefined}
                  onChange={(event) => {
                    setName(event.target.value)
                    setErrors((current) => ({ ...current, name: undefined }))
                  }}
                />
                {errors.name || namesake ? (
                  <div id="room-name-note" className="text-sm">
                    {errors.name ? (
                      <p role="alert" className="text-destructive">{errors.name}</p>
                    ) : namesake ? (
                      <p className="text-muted-foreground">{t("sameName", { path: namesake.path })}</p>
                    ) : null}
                  </div>
                ) : null}
                {namesake ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setRoomId(namesake.id)
                      setErrors((current) => ({ ...current, name: undefined }))
                    }}
                  >
                    {t("useExisting", { name: namesake.name })}
                  </Button>
                ) : null}
                <ShareScopeField id="room-share" groups={sharing.writable} value={shareWith} onChange={setHousehold} />
              </div>
            )}

            <section aria-labelledby="room-places" className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="room-places" className="text-base font-semibold">{t("places")}</h2>
                {suggested ? <AiMark /> : null}
              </div>
              {detect.isPending ? (
                <p role="status" className="text-sm text-muted-foreground">{t("detecting")}</p>
              ) : places.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("noPlaces")}</p>
              ) : null}
              {places.length > 0 ? (
                <ul ref={list} className="divide-y border-y">
                  {places.map((place, index) => {
                    const error = errors.places[place.key]
                    const label = place.name.trim() || t("unnamed")
                    const reused = existing.some((child) => same(child.name, place.name))
                    return (
                      <li key={place.key} data-place={place.key} className="space-y-1 py-2">
                        <div className="flex items-center gap-2">
                          <span aria-hidden="true" className="w-6 shrink-0 text-right text-sm tabular-nums text-muted-foreground">
                            {index + 1}
                          </span>
                          <Input
                            className="min-w-0 flex-1"
                            value={place.name}
                            maxLength={50}
                            autoComplete="off"
                            aria-label={t("placeName", { number: index + 1 })}
                            aria-invalid={error ? true : undefined}
                            aria-describedby={error || reused ? `place-note-${place.key}` : undefined}
                            onKeyDown={(event) => {
                              // 在名稱欄按 Enter 不要直接把整個房間送出
                              if (event.key === "Enter") event.preventDefault()
                            }}
                            onChange={(event) => {
                              change(place.key, { name: event.target.value })
                              if (error)
                                setErrors((current) => {
                                  const rest = { ...current.places }
                                  delete rest[place.key]
                                  return { ...current, places: rest }
                                })
                            }}
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant={place.region ? "ghost" : "outline"}
                            aria-pressed={marking === place.key}
                            aria-label={t(place.region ? "remarkLabel" : "markLabel", { name: label })}
                            onClick={() => (marking === place.key ? stopMarking() : startMarking(place))}
                          >
                            {t(place.region ? "remark" : "mark")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label={t("removeLabel", { name: label })}
                            onClick={() => removePlace(place.key)}
                          >
                            {t("remove")}
                          </Button>
                        </div>
                        {error || reused ? (
                          <p
                            id={`place-note-${place.key}`}
                            role={error ? "alert" : undefined}
                            className={error ? "pl-8 text-sm text-destructive" : "pl-8 text-sm text-muted-foreground"}
                          >
                            {error ?? t("placeReused")}
                          </p>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              ) : null}
              {places.length < MAX_PLACES ? (
                <Button type="button" variant="outline" size="sm" onClick={addPlace}>
                  {t("addPlace")}
                </Button>
              ) : null}
            </section>

            {errors.form ? <p role="alert" className="text-sm text-destructive">{errors.form}</p> : null}
            <Button type="submit" className="w-full sm:w-auto" disabled={apply.isPending || detect.isPending || upload.isPending}>
              {room ? t("saveExisting", { name: room.name }) : t("saveNew")}
            </Button>
          </div>
        </form>
      )}
    </PageFrame>
  )
}

function hasPlan(nodes: NonNullable<ReturnType<typeof useLocationTree>["data"]>, id: number): boolean {
  return nodes.some((node) => (node.id === id ? Boolean(node.floor_plan_image_id) : hasPlan(node.children ?? [], id)))
}
