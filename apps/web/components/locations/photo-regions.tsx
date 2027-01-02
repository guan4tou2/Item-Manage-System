"use client"

import { useTranslations } from "next-intl"
import { useEffect, useRef, useState, type PointerEvent } from "react"

import { AuthImage } from "@/components/common/auth-image"
import { BlockError } from "@/components/common/block-state"
import { Skeleton } from "@/components/ui/skeleton"
import { adjustRegion, dragRegion, type PlanRegion, type Point } from "@/lib/locations/floor-plan"
import { cn } from "@/lib/utils"

export interface PhotoPlace {
  key: number
  name: string
  region: PlanRegion | null
}

const ARROWS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]

/**
 * 照片與上面的框。平常點框會選到對應的位置；`marking` 指定某個位置時，在照片上拖曳就重畫它的框。
 * 只有標示中才攔截觸控，其他時候手指在照片上仍可捲動頁面。
 */
export function PhotoRegions({
  imageId,
  alt,
  places,
  marking,
  onPick,
  onChange,
  onMarked,
}: {
  imageId: string
  alt: string
  places: PhotoPlace[]
  marking: number | null
  onPick: (key: number) => void
  onChange: (key: number, region: PlanRegion) => void
  /** 拖曳畫完一個框。 */
  onMarked: () => void
}) {
  const t = useTranslations("locations.photo")
  const [retry, setRetry] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [preview, setPreview] = useState<PlanRegion | null>(null)
  const drag = useRef<{ start: Point; pointerId: number } | null>(null)
  const active = useRef<HTMLButtonElement>(null)

  // 開始標示時把焦點放到那個框：鍵盤可以直接用方向鍵調整，手機也會捲到照片。
  useEffect(() => {
    if (marking === null || !loaded) return
    active.current?.focus({ preventScroll: true })
    active.current?.scrollIntoView?.({ block: "center" })
  }, [marking, loaded])

  const point = (event: PointerEvent<HTMLDivElement>): Point => {
    const bounds = event.currentTarget.getBoundingClientRect()
    return { x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height }
  }
  const stop = () => {
    drag.current = null
    setPreview(null)
  }

  return (
    <div
      data-testid="room-photo-canvas"
      className={cn("relative w-full overflow-hidden rounded-md", marking !== null && "cursor-crosshair")}
      style={{ touchAction: marking === null ? "auto" : "none" }}
      onPointerDown={(event) => {
        if (marking === null || !loaded || event.button !== 0) return
        event.preventDefault()
        drag.current = { start: point(event), pointerId: event.pointerId }
        event.currentTarget.setPointerCapture?.(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (drag.current?.pointerId === event.pointerId) setPreview(dragRegion(drag.current.start, point(event)))
      }}
      onPointerCancel={stop}
      onPointerUp={(event) => {
        if (drag.current?.pointerId !== event.pointerId || marking === null) return
        const { start } = drag.current
        const end = point(event)
        stop()
        // 只是點一下，不是畫框：維持原本的框
        if (Math.abs(end.x - start.x) < 0.01 && Math.abs(end.y - start.y) < 0.01) return
        onChange(marking, dragRegion(start, end))
        onMarked()
      }}
    >
      <AuthImage
        key={`${imageId}:${retry}`}
        imageId={imageId}
        alt={alt}
        className="block h-auto w-full select-none"
        draggable={false}
        placeholder={<Skeleton className="aspect-[4/3] w-full" />}
        fallback={<BlockError message={t("imageError")} onRetry={() => setRetry((n) => n + 1)} />}
        onLoad={() => setLoaded(true)}
        onError={() => setLoaded(false)}
      />
      {loaded &&
        places.map((place, index) => {
          const current = marking === place.key
          const region = current && preview ? preview : place.region
          if (!region) return null
          return (
            <button
              key={place.key}
              ref={current ? active : undefined}
              type="button"
              aria-label={t(current ? "regionMarking" : "region", { number: index + 1, name: place.name || t("unnamed") })}
              className={cn(
                "absolute flex items-start justify-start overflow-hidden border-2 border-primary bg-primary/10 p-0.5 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                marking !== null && !current && "border-muted-foreground bg-transparent opacity-60",
                current && "z-10 border-[3px] bg-primary/20",
              )}
              style={{
                left: `${region.x * 100}%`,
                top: `${region.y * 100}%`,
                width: `${region.w * 100}%`,
                height: `${region.h * 100}%`,
              }}
              onClick={() => {
                if (marking === null) onPick(place.key)
              }}
              onKeyDown={(event) => {
                if (!current || !ARROWS.includes(event.key)) return
                event.preventDefault()
                const next = adjustRegion(region, event.key, event.shiftKey)
                if (next) onChange(place.key, next)
              }}
            >
              <span className="bg-background/90 text-foreground max-w-full truncate rounded-sm px-1 py-0.5 text-xs font-semibold tabular-nums">
                {index + 1}
                <span className="hidden sm:inline"> {place.name}</span>
              </span>
            </button>
          )
        })}
    </div>
  )
}
