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
  wireUpdateDetector,
  shouldReloadOnControllerChange,
} from './sw-update-detector'
import { checkReadiness, matchesReview, type Readiness } from './update-readiness'

const toastId = 'ims-app-update'
const checkEvent = 'ims-check-update'

export function CheckForUpdate() {
  const t = useTranslations('operations')
  return (
    <Button
      className="min-h-11"
      variant="outline"
      onClick={() => {
        if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production')
          toast.info(t('unsupported'))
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
  const owner = useAuthStore((s) => s.user?.id)
  const inspect = useCallback(async () => {
    const data = await checkReadiness(useAuthStore.getState().user?.id)
    if (data.owner === useAuthStore.getState().user?.id) setReview(data)
  }, [])
  const announce = useCallback(() => {
    toast(t('ready'), {
      id: toastId,
      duration: Infinity,
      description: t('intro'),
      action: { label: t('review'), onClick: () => void inspect() },
    })
  }, [t, inspect])
  useEffect(() => {
    if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') return
    const sw = navigator.serviceWorker
    let controlled = !!sw.controller
    let disposed = false,
      reloaded = false
    let cleanup: (() => void) | undefined
    const registration = sw.register('/sw.js', { updateViaCache: 'none' })
    registration
      .then((reg) => {
        if (disposed) return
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
      .catch(() => {})
    const check = async (manual: boolean) => {
      try {
        const reg = await registration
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
        {owner && (
          <div className="space-y-2 rounded-md bg-muted p-3 text-sm">
            <p>{t('queued', { items: review.items, counts: review.counts })}</p>
            {review.unreadable && (
              <p role="alert" className="font-medium">
                {t('unknown')}
              </p>
            )}
            {pending && <p>{t('syncHint')}</p>}
          </div>
        )}
        <AlertDialogFooter>
          <Button
            className="min-h-11"
            variant="outline"
            disabled={busy}
            onClick={() => setReview(null)}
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
