'use client'
import { loginUrlForCurrentPage } from '@/lib/auth/return-path'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslations } from 'next-intl'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useAuthStore } from '@/lib/auth/auth-store'
import { offlineQueue } from '@/lib/offline/runtime'
import { listOfflineStocktakes } from '@/lib/offline/stocktake'
import { useLogout } from '@/lib/auth/use-auth'

function subscribe(fn: () => void) {
  window.addEventListener('ims-device', fn)
  window.addEventListener('storage', fn)
  return () => {
    window.removeEventListener('ims-device', fn)
    window.removeEventListener('storage', fn)
  }
}
export function useLocalSetting(name: string, initial: string, device = false) {
  const owner = useAuthStore((s) => s.user?.id)
  const key = 'ims-living:' + (device ? 'device' : owner) + ':' + name
  const get = useCallback(() => {
    try {
      return localStorage.getItem(key) ?? initial
    } catch {
      return initial
    }
  }, [key, initial])
  const current = useSyncExternalStore(subscribe, get, () => initial)
  function set(value: string) {
    try {
      localStorage.setItem(key, value)
      window.dispatchEvent(new Event('ims-device'))
    } catch {
      return
    }
  }
  return [current, set] as const
}

function useExit() {
  const logout = useLogout()
  const busy = useRef(false)
  const exit = useRef(() => {})
  useEffect(() => {
    exit.current = () => {
      if (busy.current) return
      busy.current = true
      // Hide private content immediately even when the server is temporarily unreachable.
      document.documentElement.dataset.imsLocked = 'true'
      const clear = () => {
        useAuthStore.getState().clear()
        document.cookie = 'ims_token=; Max-Age=0; Path=/; SameSite=Lax'
        // 閒置登出：重新登入後回到原本的頁面
        window.location.replace(loginUrlForCurrentPage())
      }
      const timer = window.setTimeout(clear, 3500)
      logout.mutate(undefined, {
        onSettled: () => {
          clearTimeout(timer)
          clear()
        },
      })
    }
  })
  return useCallback(() => exit.current(), [])
}

export function DeviceGuard() {
  const [large] = useLocalSetting('large', '0')
  const [timeout] = useLocalSetting('timeout', '0', true)
  const exit = useExit()
  useEffect(() => {
    document.documentElement.classList.toggle('ims-large', large === '1')
    return () => document.documentElement.classList.remove('ims-large')
  }, [large])
  useEffect(() => {
    const interval = Number(timeout) * 60000
    if (!interval) return
    let timer = 0
    let deadline = Date.now() + interval
    function check() {
      if (Date.now() >= deadline) exit()
    }
    function reset() {
      if (Date.now() >= deadline) {
        exit()
        return
      }
      deadline = Date.now() + interval
      clearTimeout(timer)
      timer = window.setTimeout(check, interval + 50)
    }
    const events = ['pointerdown', 'keydown', 'scroll', 'input']
    reset()
    events.forEach((e) => document.addEventListener(e, reset, true))
    document.addEventListener('visibilitychange', check)
    return () => {
      clearTimeout(timer)
      events.forEach((e) => document.removeEventListener(e, reset, true))
      document.removeEventListener('visibilitychange', check)
    }
  }, [timeout, exit])
  return null
}

/**
 * 這台裝置的設定：放大文字（存在這個帳號的瀏覽器）與共用裝置的閒置登出（整台裝置）。
 * 語言、主題與幣別在「設定 → 偏好」。
 */
export function DeviceSettings() {
  const t = useTranslations('living')
  const [large, setLarge] = useLocalSetting('large', '0')
  const [timeout, setTimeoutValue] = useLocalSetting('timeout', '0', true)
  const [ask, setAsk] = useState<string | null>(null)
  const exit = useExit()
  const owner = useAuthStore((s) => s.user?.id)
  async function switchUser() {
    if (owner) {
      try {
        const [queue, counts] = await Promise.all([
          offlineQueue.storage.list(owner),
          listOfflineStocktakes(owner),
        ])
        const n = queue.length + counts.reduce((sum, row) => sum + row.counts.length, 0)
        if (n) return setAsk(t('unsynced', { n }))
      } catch {
        return setAsk(t('queueUnknown'))
      }
    }
    exit()
  }
  return (
    <section className="max-w-measure space-y-6 text-sm">
      <div className="space-y-1">
        <h2 className="text-base font-semibold">{t('custom')}</h2>
        <label className="flex min-h-11 items-center gap-3">
          <Checkbox
            checked={large === '1'}
            onCheckedChange={(value) => setLarge(value === true ? '1' : '0')}
          />
          {t('large')}
        </label>
      </div>
      <div className="space-y-2">
        <h2 className="text-base font-semibold">{t('shared')}</h2>
        <label className="flex min-h-11 flex-wrap items-center justify-between gap-2">
          {t('timeout')}
          <select
            className="min-h-11 rounded-md border border-input bg-background px-3 text-base sm:text-sm"
            value={timeout}
            onChange={(e) => setTimeoutValue(e.target.value)}
          >
            {[0, 1, 5, 15, 30].map((n) => (
              <option value={n} key={n}>
                {n ? t('mins', { n }) : t('off')}
              </option>
            ))}
          </select>
        </label>
        {timeout !== '0' && <p className="text-muted-foreground">{t('autoHint')}</p>}
        <Button variant="outline" onClick={() => void switchUser()}>
          {t('switch')}
        </Button>
      </div>
      <AlertDialog open={ask !== null} onOpenChange={(open) => !open && setAsk(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('switchConfirm')}</AlertDialogTitle>
            <AlertDialogDescription>{ask}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('stay')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={exit}>
              {t('signOut')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
