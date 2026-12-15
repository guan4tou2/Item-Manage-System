'use client'
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { ArrowDown, ArrowUp, UserRound } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { useAuthStore } from '@/lib/auth/auth-store'
import { offlineQueue } from '@/lib/offline/runtime'
import { listOfflineStocktakes } from '@/lib/offline/stocktake'
import { useLogout } from '@/lib/auth/use-auth'
import { useReadOnly } from '@/lib/auth/use-readonly'

const tasks = ['today', 'food', 'organize', 'tools'] as const
export type Task = (typeof tasks)[number]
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

export function useOrder() {
  const [order, setOrder] = useLocalSetting('order', tasks.join(','))
  const arranged = [...tasks].sort((a, b) => order.indexOf(a) - order.indexOf(b))
  function swap(index: number, by: number) {
    const next = [...arranged]
    const [task] = next.splice(index, 1)
    if (task) next.splice(index + by, 0, task)
    setOrder(next.join(','))
  }
  return { arranged, swap }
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
        window.location.replace('/login')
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

export function DeviceSettings() {
  const t = useTranslations('living')
  const [large, setLarge] = useLocalSetting('large', '0')
  const [timeout, setTimeoutValue] = useLocalSetting('timeout', '0', true)
  const [preferred, setPreferred] = useLocalSetting('preferred', 'use')
  const { arranged, swap } = useOrder()
  const exit = useExit()
  const readOnly = useReadOnly()
  const owner = useAuthStore((s) => s.user?.id)
  async function switchUser() {
    if (owner) {
      try {
        const [queue, counts] = await Promise.all([
          offlineQueue.storage.list(owner),
          listOfflineStocktakes(owner),
        ])
        const n = queue.length + counts.reduce((sum, row) => sum + row.counts.length, 0)
        if (n && !window.confirm(t('unsynced', { n }))) return
      } catch {
        if (!window.confirm(t('queueUnknown'))) return
      }
    }
    exit()
  }
  return (
    <div className="space-y-5 rounded-lg border bg-card p-4 text-sm">
      <h2 className="text-base font-semibold">{t('custom')}</h2>
      <label className="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          className="size-5"
          checked={large === '1'}
          onChange={(e) => setLarge(e.target.checked ? '1' : '0')}
        />
        {t('large')}
      </label>
      {!readOnly && (
        <label className="flex flex-wrap items-center justify-between gap-2">
          {t('selectAction')}
          <select
            className="min-h-11 rounded-md border bg-background px-3"
            value={preferred}
            onChange={(e) => setPreferred(e.target.value)}
          >
            {(['use', 'restock', 'move'] as const).map((k) => (
              <option key={k} value={k}>
                {t(k)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div>
        <h3 className="font-medium">{t('sort')}</h3>
        {arranged.map((k, i) => (
          <div className="flex items-center justify-between border-b py-1" key={k}>
            <span>{t(k)}</span>
            <div>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('up') + ' ' + t(k)}
                disabled={!i}
                onClick={() => swap(i, -1)}
              >
                <ArrowUp />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('down') + ' ' + t(k)}
                disabled={i === arranged.length - 1}
                onClick={() => swap(i, 1)}
              >
                <ArrowDown />
              </Button>
            </div>
          </div>
        ))}
      </div>
      <h3 className="font-semibold">{t('shared')}</h3>
      <p className="text-muted-foreground">{t('switchHint')}</p>
      <label className="flex flex-wrap items-center justify-between gap-2">
        {t('timeout')}
        <select
          className="min-h-11 rounded-md border bg-background px-3"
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
      <Button variant="outline" onClick={switchUser}>
        <UserRound aria-hidden />
        {t('switch')}
      </Button>
    </div>
  )
}
