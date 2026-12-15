"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useTranslations } from "next-intl"
import { ChevronDown } from "lucide-react"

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
          "flex items-center gap-1 rounded-md px-3 py-3 text-sm whitespace-nowrap transition-colors",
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

const secondary = new Set(["categories", "locations", "notifications", "lists", "collab", "settings", "stocktakes"])

function MoreMenu() {
  const t = useTranslations()
  const pathname = usePathname()
  const links = NAV_ITEMS.filter(item => secondary.has(item.key))
  return <DropdownMenu>
    <DropdownMenuTrigger className={cn("flex min-h-11 items-center gap-1 rounded-md px-3 text-sm hover:bg-accent",links.some(i => pathname.startsWith(i.href)) ? "bg-accent" : "text-muted-foreground")}>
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
      <nav aria-label={t("a11y.mainNav")} className="hidden min-w-0 items-center gap-1 overflow-x-auto lg:ml-3 lg:flex">
        {NAV_ITEMS.filter(i => !secondary.has(i.key)).map((item) => {
          if (item.key === "statistics") {
            return <StatsMenu key={item.key} />
          }
          const active = pathname.startsWith(item.href)
          return (
            <Link
              key={item.key}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-offset-[-2px]",
                active
                  ? "bg-accent text-primary"
                  : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              )}
            >
              {t(item.labelKey as never)}{item.key === "items" && <PendingBadge />}
            </Link>
          )
        })}
        <MoreMenu />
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
