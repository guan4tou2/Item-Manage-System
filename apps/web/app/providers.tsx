"use client"

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { usePathname } from "next/navigation"
import { ThemeProvider, useTheme } from "next-themes"
import { useEffect, useState, type ReactNode } from "react"

import { useAuthStore } from "@/lib/auth/auth-store"
import { useTokenCookieSync } from "@/lib/auth/cookie-sync"
import { TimeoutError } from "@/lib/api/client"
import { isDeterministicFailure } from "@/lib/api/errors"
import { Toaster } from "@/components/ui/sonner"
import { LocaleSync } from "@/lib/locale/locale-sync"
import { ThemeSync } from "@/lib/theme/theme-sync"

function GlobalSyncers() {
  useTokenCookieSync()
  return null
}

/** 手動切換亮暗時，瀏覽器外框色（theme-color）跟著 `--canvas` 走（DESIGN.md §3.5）。 */
function ThemeColorSync() {
  const { resolvedTheme } = useTheme()
  useEffect(() => {
    const canvas = getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim()
    if (!canvas) return
    const color = `hsl(${canvas.replace(/\s+/g, ", ")})`
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      meta.setAttribute("content", color)
    })
  }, [resolvedTheme])
  return null
}

export function Providers({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const isPublicShare = pathname === "/share"
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60_000,
            refetchOnWindowFocus: false,
            // 4xx（404/401/403…）是確定性結果，重試只會延後錯誤 UI
            // （例如「找不到此物品」預設要等約 7 秒重試完才顯示）。
            // 網路錯誤與 5xx 只再試一次、間隔 1 秒；已等到逾時的不再重試。
            // 原本重試兩次加指數退避，伺服器停擺時要 20–30 秒才看得到錯誤。
            retry: (failureCount, error) => {
              if (isDeterministicFailure(error) || error instanceof TimeoutError) return false
              return failureCount < 1
            },
            retryDelay: 1000,
          },
        },
      }),
  )

  useEffect(() => useAuthStore.subscribe((state, previous) => {
    if (state.user?.id !== previous.user?.id) client.clear()
  }), [client])

  return (
    <QueryClientProvider client={client}>
      <ThemeProvider
        attribute="class"
        defaultTheme="system"
        enableSystem
        disableTransitionOnChange
      >
        {!isPublicShare && <>
          <GlobalSyncers />
          <ThemeSync />
          <LocaleSync />
        </>}
        <ThemeColorSync />
        {children}
        <Toaster richColors closeButton />
      </ThemeProvider>
    </QueryClientProvider>
  )
}
