"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"

import { BlockError } from "@/components/common/block-state"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useBarcodeLookup } from "@/lib/hooks/use-barcode-lookup"
import { useEinvoiceCapture } from "@/lib/hooks/use-einvoice"
import { canonicalizeBarcode, isBarcodeLike } from "@/lib/scan/barcode"
import { createBarcodeEngine, type BarcodeEngine } from "@/lib/scan/barcode-engine"
import { cn } from "@/lib/utils"
import {
  extractLocationIdFromPayload,
  locationItemsPath,
} from "@/lib/scan/location-link"

import { BarcodeCandidates } from "./barcode-candidates"
import { EinvoicePanel } from "./einvoice-panel"
import { BarcodeUnknownCard } from "./barcode-unknown-card"
import { ScanItemResult } from "./scan-item-result"

/**
 * Best-effort extraction of an item UUID from a decoded QR payload.
 * Accepts either a full URL ending in /items/{uuid} or a bare UUID.
 * Returns null if we can't confidently identify one.
 */
export function extractItemIdFromPayload(payload: string): string | null {
  const trimmed = payload.trim()
  const uuidRe = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

  // Try full URL → look for /items/<uuid> anywhere in the path
  try {
    const url = new URL(trimmed)
    const match = url.pathname.match(new RegExp(`/items/(${uuidRe.source})`))
    if (match && match[1]) return match[1].toLowerCase()
  } catch {
    // not a URL, fall through
  }

  // Bare-UUID fallback (whole payload is a UUID)
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return trimmed.toLowerCase()
  }
  return null
}

type Status = "starting" | "scanning" | "paused" | "denied" | "unsupported" | "error"

/**
 * 掃描頁的主體：相機取景＋手動輸入（鍵盤或 USB 掃描器）在左，結果在右（手機上下排列）。
 *
 * - 物品標籤或條碼對到一件物品 → 就地顯示數量並可取用／補貨，不離開掃描頁。
 * - 條碼對到多件 → 候選清單；沒對到 → 帶著條碼去新增。
 * - 位置標籤 → 前往該位置的物品清單。
 * - 電子發票 QR Code → 匯入流程（{@link EinvoicePanel}）。
 * - 沒有相機或權限被拒 → 不顯示取景框，輸入框排在最前面。
 */
export function QrScannerView() {
  const t = useTranslations()
  const router = useRouter()
  const describe = useApiErrorMessage()
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const engineRef = useRef<BarcodeEngine | null>(null)
  const statusRef = useRef<Status>("starting")
  const [status, setStatusState] = useState<Status>("starting")
  const [manualValue, setManualValue] = useState("")
  const [lookupCode, setLookupCode] = useState<string | null>(null)
  const [itemId, setItemId] = useState<string | null>(null)
  const [unreadable, setUnreadable] = useState<string | null>(null)
  const lookup = useBarcodeLookup(lookupCode)
  const einvoice = useEinvoiceCapture()
  const offerEinvoice = einvoice.offer
  const resetEinvoice = einvoice.reset

  const setStatus = useCallback((next: Status) => {
    statusRef.current = next
    setStatusState(next)
  }, [])

  const stopEngine = useCallback(() => {
    engineRef.current?.stop()
    engineRef.current = null
  }, [])

  /** 讀到結果後先停下相機，避免手指要按「取用」時畫面被下一個條碼換掉。 */
  const pause = useCallback(() => {
    stopEngine()
    if (statusRef.current === "scanning" || statusRef.current === "starting") setStatus("paused")
  }, [setStatus, stopEngine])

  /**
   * 掃描與手動輸入共用的分流。回傳 false 表示內容不是標籤、條碼或發票。
   */
  const handlePayload = useCallback(
    (payload: string): boolean => {
      // 電子發票證明聯的左／右 QR Code → 交給 EinvoicePanel 引導匯入
      if (offerEinvoice(payload)) {
        pause()
        setLookupCode(null)
        setItemId(null)
        setUnreadable(null)
        return true
      }
      const id = extractItemIdFromPayload(payload)
      if (id) {
        pause()
        resetEinvoice()
        setLookupCode(null)
        setUnreadable(null)
        setItemId(id)
        return true
      }
      // 位置標籤（/items?location={id}）→ 該位置的物品清單
      const locationId = extractLocationIdFromPayload(payload)
      if (locationId) {
        stopEngine()
        router.push(locationItemsPath(locationId) as never)
        return true
      }
      if (isBarcodeLike(payload)) {
        pause()
        resetEinvoice()
        setItemId(null)
        setUnreadable(null)
        setLookupCode(canonicalizeBarcode(payload))
        return true
      }
      return false
    },
    [offerEinvoice, pause, resetEinvoice, router, stopEngine],
  )

  const handleDecoded = useCallback(
    (payload: string) => {
      if (handlePayload(payload)) {
        // Android 上的加強回饋；畫面同時有文字變化（DESIGN.md §6、§8）
        if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
          navigator.vibrate?.(30)
        }
        return
      }
      // 不是本系統的標籤：留著相機繼續掃，只說明讀到了什麼
      setUnreadable((current) => (current === payload ? current : payload))
    },
    [handlePayload],
  )

  const start = useCallback(async () => {
    const video = videoRef.current
    if (!video) return
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("unsupported")
      return
    }
    stopEngine()
    setStatus("starting")
    try {
      engineRef.current = await createBarcodeEngine(video, handleDecoded)
      setStatus("scanning")
    } catch (err: unknown) {
      const name = (err as Error)?.name ?? ""
      const msg = (err as Error)?.message ?? ""
      // 有些瀏覽器被拒後丟的不是 NotAllowedError：再問一次權限狀態，才能說對原因（RO-27）
      let permission = ""
      try {
        permission = (await navigator.permissions.query({ name: "camera" as PermissionName })).state
      } catch {
        // 不支援查詢相機權限的瀏覽器：照錯誤名稱判斷
      }
      if (
        permission === "denied" ||
        name === "NotAllowedError" ||
        /permission|denied|notallowed/i.test(msg)
      ) {
        setStatus("denied")
      } else if (name === "NotFoundError" || name === "NotReadableError") {
        setStatus("unsupported")
      } else {
        setStatus("error")
      }
    }
  }, [handleDecoded, setStatus, stopEngine])

  useEffect(() => {
    // 進入掃描頁就是要掃描：直接啟動相機（權限在這時才請求）
    void start()
    return () => {
      stopEngine()
    }
  }, [start, stopEngine])

  useEffect(() => {
    // 桌面（滑鼠／鍵盤）把焦點放在輸入框，USB 掃描器一接上就能用；觸控裝置不主動叫出鍵盤
    if (window.matchMedia?.("(pointer: fine)").matches) inputRef.current?.focus()
  }, [])

  /** 取用／補貨完成或使用者按下「繼續掃描」：相機原本在掃就接著掃。 */
  const resume = useCallback(() => {
    if (statusRef.current === "paused") void start()
  }, [start])

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault()
    const value = manualValue.trim()
    if (!value) return
    if (handlePayload(value)) {
      // 清空並留住焦點：USB 掃描器可以連續掃
      setManualValue("")
      inputRef.current?.focus()
      return
    }
    // 不是網址、ID 或條碼：當成名稱搜尋
    router.push(`/items?q=${encodeURIComponent(value)}` as never)
  }

  function closeEinvoice() {
    resetEinvoice()
    resume()
  }

  const matches = lookup.data?.local_matches ?? []
  const shownItemId = itemId ?? (matches.length === 1 ? (matches[0]?.id ?? null) : null)
  const shownMatch = matches.find((match) => match.id === shownItemId)
  const cameraUnavailable = status === "denied" || status === "unsupported" || status === "error"
  const hasResult =
    einvoice.active || shownItemId !== null || lookupCode !== null || unreadable !== null

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start lg:gap-8">
      <div className="space-y-4">
        {/* 停用時仍保留 video 節點，讓引擎下次啟動時可以直接接上 */}
        <div
          className={cn(
            "relative w-full overflow-hidden rounded-lg border bg-black lg:aspect-square",
            // 手機上暫停時收成一列，讓結果往上移到拇指搆得到的位置
            status === "paused" ? "h-16 lg:h-auto" : "aspect-[4/3]",
            cameraUnavailable && "hidden",
          )}
        >
          <video ref={videoRef} className="h-full w-full object-cover" playsInline muted />
          {status === "scanning" ? (
            <div
              className="pointer-events-none absolute inset-8 rounded-sm border-2 border-white/70"
              aria-hidden
            />
          ) : null}
          {status === "starting" ? (
            <p
              role="status"
              className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-white"
            >
              {t("scan.camera.starting")}
            </p>
          ) : null}
          {status === "paused" ? (
            <div className="absolute inset-0 flex items-center justify-center bg-black/60 p-2">
              <Button type="button" variant="secondary" onClick={() => void start()}>
                {t("scan.camera.resume")}
              </Button>
            </div>
          ) : null}
        </div>
        <form method="post" onSubmit={handleManualSubmit} className="space-y-2">
          <Label htmlFor="scan-manual-input">{t("scan.manual.label")}</Label>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <Input
              id="scan-manual-input"
              ref={inputRef}
              type="text"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="search"
              value={manualValue}
              onChange={(e) => setManualValue(e.target.value)}
              placeholder={t("scan.manual.placeholder")}
            />
            <Button type="submit" variant={cameraUnavailable ? "default" : "outline"}>
              {t("scan.manual.go")}
            </Button>
          </div>
        </form>
        {cameraUnavailable ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            <p role="status" className="min-w-0 flex-1 basis-56 text-muted-foreground">
              {t(`scan.camera.${status as "denied"}`)}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => void start()}>
              {t("scan.camera.restart")}
            </Button>
          </div>
        ) : null}
      </div>

      <div className="min-w-0">
        <div aria-live="polite" data-testid="scan-result">
          {hasResult ? (
            <div className="space-y-4 rounded-lg border bg-card p-4">
              {einvoice.active ? (
                <EinvoicePanel
                  capture={einvoice}
                  onScanMore={resume}
                  onClose={closeEinvoice}
                />
              ) : null}

              {shownItemId ? (
                <ScanItemResult
                  key={shownItemId}
                  id={shownItemId}
                  match={shownMatch}
                  onRecorded={resume}
                />
              ) : null}

              {lookupCode && lookup.isFetching && !lookup.data ? (
                <p data-testid="barcode-lookup-loading" role="status" className="text-sm">
                  {t("scan.lookup.loading")}
                </p>
              ) : null}

              {lookupCode && lookup.isError && !lookup.isFetching ? (
                <div data-testid="barcode-lookup-error">
                  <BlockError
                    message={describe(lookup.error, t("scan.lookup.error"))}
                    onRetry={() => void lookup.refetch()}
                  />
                </div>
              ) : null}

              {!itemId && matches.length > 1 ? (
                <BarcodeCandidates matches={matches} onSelect={setItemId} />
              ) : null}

              {lookupCode && lookup.data && matches.length === 0 ? (
                <BarcodeUnknownCard result={lookup.data} onRetry={() => void lookup.refetch()} />
              ) : null}

              {unreadable && !einvoice.active && !shownItemId && !lookupCode ? (
                <div className="space-y-1 text-sm" data-testid="scan-unreadable">
                  <p>{t("scan.result.notFound")}</p>
                  <code className="block font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {unreadable}
                  </code>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("scan.hint")}</p>
          )}
        </div>
      </div>
    </div>
  )
}
