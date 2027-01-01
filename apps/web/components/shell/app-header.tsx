"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useTranslations } from "next-intl"
import { ChevronDown } from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { PendingBadge } from "@/components/offline/offline-status"
import { cn } from "@/lib/utils"

import { InstallPwaButton } from "@/components/pwa/install-pwa-button"

import { SiteBrand } from "@/components/common/site-brand"
import { MobileNav } from "./mobile-nav"
import { NAV_ITEMS, STATS_MENU_ITEMS } from "./nav-items"
import { NotificationBell } from "./notification-bell"
import { UserMenu } from "./user-menu"

/** 桌面「統計」第二層下拉（D8）；/statistics 與 /reports 皆視為 active。 */
function StatsMenu() {
  const t = useTranslations()
  const pathname = usePathname()
  const active = STATS_MENU_ITEMS.some((item) => pathname.startsWith(item.href))

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "flex min-h-11 items-center gap-1 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors",
          active
            ? "bg-accent text-primary"
            : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
        )}
      >
        {t("nav.statistics")}
        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {STATS_MENU_ITEMS.map((item) => (
          <DropdownMenuItem key={item.key} asChild>
            <Link aria-current={pathname.startsWith(item.href)?"page":undefined} href={item.href}>{t(item.labelKey as never)}</Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** 只放在「更多」的入口：分類會併入設定，通知有鈴鐺，設定在使用者選單也有。 */
const secondary = new Set(["categories", "notifications", "settings"])
/** 空間夠就直接列在頁首、不夠才收進「更多」的入口，依此順序由後往前收。 */
const optional = ["stocktakes", "locations", "lists", "collab"] as const
const optionalKeys = new Set<string>(optional)

const navLinkClass =
  "inline-flex min-h-11 shrink-0 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-offset-[-2px]"

/**
 * 桌面頁首盡量用掉寬度（DESIGN.md §7.1）：導覽列是一列會換行但只露出第一行的 flex，
 * 換到第二行的入口改由「更多」提供。用量測而不是固定斷點，英文或大字級下也不會溢出。
 */
function useOverflowingKeys() {
  const ref = useRef<HTMLDivElement>(null)
  // 量測前先當作全部放不下，避免伺服器輸出的畫面先溢出再收回
  const [overflowing, setOverflowing] = useState<ReadonlySet<string>>(optionalKeys)

  useLayoutEffect(() => {
    const row = ref.current
    if (!row) return
    const measure = () => {
      const entries = [...row.querySelectorAll<HTMLElement>("[data-nav-key]")]
      const firstTop = entries[0]?.offsetTop ?? 0
      const next = new Set(
        entries.filter((entry) => entry.offsetTop > firstTop).map((entry) => entry.dataset.navKey ?? ""),
      )
      setOverflowing((previous) =>
        previous.size === next.size && [...next].every((key) => previous.has(key)) ? previous : next,
      )
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [])

  return { ref, overflowing }
}

/** 收進「更多」的入口仍留在版面上供量測，但要移出 Tab 順序與無障礙樹。 */
function collapsed(hidden: boolean) {
  return hidden ? { inert: true, "aria-hidden": true } : {}
}

function MoreMenu({ overflowing }: { overflowing: ReadonlySet<string> }) {
  const t = useTranslations()
  const pathname = usePathname()
  const links = NAV_ITEMS.flatMap((item) => {
    if (item.key === "statistics") return overflowing.has(item.key) ? STATS_MENU_ITEMS : []
    return secondary.has(item.key) || overflowing.has(item.key) ? [item] : []
  })
  return <DropdownMenu>
    <DropdownMenuTrigger className={cn("flex min-h-11 shrink-0 items-center gap-1 rounded-md px-3 text-sm hover:bg-accent",links.some(i => pathname.startsWith(i.href)) ? "bg-accent" : "text-muted-foreground")}>
      {t("home.more")}<ChevronDown className="size-4" aria-hidden/>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-44">
      {links.map(item => <DropdownMenuItem key={item.key} asChild><Link aria-current={pathname.startsWith(item.href)?"page":undefined} className="min-h-11" href={item.href}>{t(item.labelKey as never)}</Link></DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>
}

export function AppHeader() {
  const t = useTranslations()
  const pathname = usePathname()
  const { ref, overflowing } = useOverflowingKeys()
  // 常用入口在前，空間不夠時從最後面的開始收進「更多」
  const inline = [
    ...NAV_ITEMS.filter((item) => !secondary.has(item.key) && !optionalKeys.has(item.key)),
    ...optional.map((key) => NAV_ITEMS.find((item) => item.key === key)).filter((item) => item !== undefined),
  ]

  return (
    <header className="sticky top-0 z-40 border-b bg-card print:hidden">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-1 px-2 sm:gap-3 sm:px-6 lg:h-16">
      <MobileNav />
      <Link
        href="/dashboard"
        className="flex min-h-11 min-w-0 flex-1 items-center lg:max-w-56 lg:flex-initial"
      >
        <SiteBrand className="max-w-full" />
      </Link>
      <nav aria-label={t("a11y.mainNav")} className="hidden min-w-0 flex-1 items-center gap-1 lg:ml-3 lg:flex">
        <div ref={ref} className="flex h-11 min-w-0 flex-wrap items-center gap-x-1 overflow-hidden">
          {inline.map((item) => {
            const hidden = overflowing.has(item.key)
            if (item.key === "statistics") {
              return (
                <span key={item.key} data-nav-key={item.key} {...collapsed(hidden)} className={cn("shrink-0", hidden && "invisible")}>
                  <StatsMenu />
                </span>
              )
            }
            const active = pathname.startsWith(item.href)
            return (
              <Link
                key={item.key}
                href={item.href}
                data-nav-key={item.key}
                {...collapsed(hidden)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  navLinkClass,
                  hidden && "invisible",
                  active
                    ? "bg-accent text-primary"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                )}
              >
                {t(item.labelKey as never)}{item.key === "items" && <PendingBadge />}
              </Link>
            )
          })}
        </div>
        <MoreMenu overflowing={overflowing} />
      </nav>
      <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
        <InstallPwaButton />
        <NotificationBell />
        <UserMenu />
      </div>
      </div>
    </header>
  )
}
