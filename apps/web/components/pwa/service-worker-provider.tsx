'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { useAuthStore } from '@/lib/auth/auth-store'
import {
  applyUpdate,
  canRegisterServiceWorker,
  shouldReloadOnControllerChange,
  SW_FAILED_KEY,
  wireUpdateDetector,
} from './sw-update-detector'
import { checkReadiness, matchesReview, type Readiness } from './update-readiness'

const toastId = 'ims-app-update'
const checkEvent = 'ims-check-update'

/** 這個環境能不能有 service worker（正式建置、瀏覽器支援、安全來源）。 */
function swPossible(): boolean {
  return (
    process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator && window.isSecureContext
  )
}

function failedBefore(): boolean {
  try {
    return sessionStorage.getItem(SW_FAILED_KEY) !== null
  } catch {
    return false
  }
}

function rememberFailure(failed: boolean) {
  try {
    if (failed) sessionStorage.setItem(SW_FAILED_KEY, '1')
    else sessionStorage.removeItem(SW_FAILED_KEY)
  } catch {
    // 不能用 sessionStorage 時，下次載入再試一次也無妨
  }
}

export function CheckForUpdate() {
  const t = useTranslations('operations')
  return (
    <Button
      className="min-h-11"
      variant="outline"
      onClick={() => {
        if (!swPossible()) toast.info(t('unsupported'))
        else window.dispatchEvent(new Event(checkEvent))
      }}
    >
      {t('check')}
    </Button>
  )
}

export function ServiceWorkerProvider() {
  const t = useTranslations('operations')
  const [review, setReview] = useState<Readiness | null>(null)
  const [busy, setBusy] = useState(false)
  const waiting = useRef<ServiceWorker | null>(null)
  const changed = useRef(false)
  const accepted = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  // 使用者按了「稍後再說」或關掉提示：這個分頁不再自動跳出，手動「檢查新版本」仍可更新。
  const snoozed = useRef(false)
  const owner = useAuthStore((s) => s.user?.id)
  const inspect = useCallback(async () => {
    const data = await checkReadiness(useAuthStore.getState().user?.id)
    if (data.owner === useAuthStore.getState().user?.id) setReview(data)
  }, [])
  const announce = useCallback(() => {
    if (snoozed.current) return
    toast(t('ready'), {
      id: toastId,
      duration: Infinity,
      action: { label: t('review'), onClick: () => void inspect() },
      cancel: {
        label: t('later'),
        onClick: () => {
          snoozed.current = true
        },
      },
      onDismiss: () => {
        snoozed.current = true
      },
    })
  }, [t, inspect])
  useEffect(() => {
    if (!swPossible()) return
    const sw = navigator.serviceWorker
    let controlled = !!sw.controller
    let disposed = false,
      reloaded = false
    let cleanup: (() => void) | undefined
    let registration: Promise<ServiceWorkerRegistration> | null = null
    const start = () => {
      const attempt = sw.register('/sw.js', { updateViaCache: 'none' })
      registration = attempt
      attempt
        .then((reg) => {
          rememberFailure(false)
          if (disposed) return
          cleanup?.()
          cleanup = wireUpdateDetector(reg, sw, {
            onUpdateReady: (worker) => {
              waiting.current = worker
              announce()
            },
            onControllerChange: () => {
              if (
                !shouldReloadOnControllerChange({
                  reloaded,
                  initiallyControlled: controlled,
                  updateAccepted: accepted.current,
                })
              ) {
                controlled = true
                return
              }
              // A different tab may have accepted the update while this tab is editing.
              changed.current = true
              if (!accepted.current) {
                announce()
                return
              }
              clearTimeout(timer.current)
              reloaded = true
              window.location.reload()
            },
          })
        })
        .catch(() => {
          // 註冊不了（腳本抓不到、憑證或瀏覽器政策）：離線功能停用，頁面照常運作。
          // 連線中才記下來，離線造成的失敗下次載入再試。
          if (navigator.onLine) rememberFailure(true)
          if (registration === attempt) registration = null
        })
      return attempt
    }
    if (
      canRegisterServiceWorker({
        production: true,
        supported: true,
        secure: true,
        failedBefore: failedBefore(),
      })
    )
      void start()
    const check = async (manual: boolean) => {
      try {
        // 自動檢查不重試失敗過的註冊；使用者手動檢查才再試一次。
        if (!registration && !manual) return
        const reg = await (registration ?? start())
        if (!changed.current && !reg.waiting) await reg.update()
        if (disposed) return
        if (reg.waiting) waiting.current = reg.waiting
        if (reg.waiting || changed.current) {
          if (manual) await inspect()
          else announce()
        } else if (manual) toast.info(t(reg.installing ? 'installing' : 'latest'))
      } catch {
        if (manual) toast.error(t('checkFailed'))
      }
    }
    const onRequest = () => void check(true)
    const refresh = window.setInterval(
      () => {
        if (navigator.onLine && !document.hidden) void check(false)
      },
      60 * 60 * 1000,
    )
    window.addEventListener(checkEvent, onRequest)
    return () => {
      disposed = true
      cleanup?.()
      clearTimeout(timer.current)
      clearInterval(refresh)
      window.removeEventListener(checkEvent, onRequest)
    }
  }, [announce, inspect, t])
  async function confirm() {
    if (!review || busy) return
    setBusy(true)
    const latest = await checkReadiness(useAuthStore.getState().user?.id)
    if (!matchesReview(latest, review) || latest.owner !== useAuthStore.getState().user?.id) {
      setReview(latest)
      setBusy(false)
      toast.info(t('changed'))
      return
    }
    if (!navigator.onLine) {
      setBusy(false)
      toast.error(t('offline'))
      return
    }
    if (changed.current) {
      window.location.reload()
      return
    }
    const worker = waiting.current
    if (!worker || worker.state === 'redundant') {
      setBusy(false)
      toast.error(t('checkFailed'))
      return
    }
    accepted.current = true
    const fail = () => {
      accepted.current = false
      setBusy(false)
      toast.error(t('checkFailed'))
    }
    try {
      applyUpdate(worker)
      timer.current = window.setTimeout(fail, 12000)
    } catch {
      fail()
    }
  }
  if (!review || review.owner !== owner) return null
  const pending = review.counts + review.items > 0
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) setReview(null)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('ready')}</AlertDialogTitle>
          <AlertDialogDescription>{t('unsaved')}</AlertDialogDescription>
        </AlertDialogHeader>
        {owner && (pending || review.unreadable) ? (
          <div className="space-y-2 text-sm">
            {pending ? <p>{t('queued', { items: review.items, counts: review.counts })}</p> : null}
            {review.unreadable ? (
              <p role="alert" className="font-medium">
                {t('unknown')}
              </p>
            ) : null}
          </div>
        ) : null}
        <AlertDialogFooter>
          <Button
            className="min-h-11"
            variant="outline"
            disabled={busy}
            onClick={() => {
              snoozed.current = true
              setReview(null)
            }}
          >
            {t('later')}
          </Button>
          <Button className="min-h-11" disabled={busy} onClick={() => void confirm()}>
            {t(busy ? 'applying' : pending || review.unreadable ? 'anyway' : 'apply')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
