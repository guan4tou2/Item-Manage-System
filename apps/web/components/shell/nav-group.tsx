"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"
import { ChevronDown } from "lucide-react"
import { useState } from "react"

import { PendingBadge } from "@/components/offline/offline-status"
import { cn } from "@/lib/utils"

import { isNavActive, type NavGroup as NavGroupDef } from "./nav-items"

interface Props {
  group: NavGroupDef
  /** 目前路徑，用於 active 樣式。 */
  pathname: string
  /** 點了入口之後呼叫（關閉抽屜）；前往由連結本身負責。 */
  onSelect: () => void
}

/** 行動 drawer 的二層群組（D8）：群組標題可收合，預設展開。 */
export function NavGroup({ group, pathname, onSelect }: Props) {
  const t = useTranslations()
  const [expanded, setExpanded] = useState(true)

  return (
    <div>
      <button
        type="button"
        data-testid={`nav-group-header-${group.id}`}
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="text-muted-foreground hover:bg-accent/50 flex min-h-11 w-full items-center justify-between rounded-md px-3 py-2 text-xs font-semibold tracking-wide uppercase"
      >
        {t(group.labelKey as never)}
        <ChevronDown
          className={cn(
            "h-4 w-4 transition-transform",
            !expanded && "-rotate-90",
          )}
          aria-hidden="true"
        />
      </button>
      {expanded && (
        <div
          data-testid={`nav-group-items-${group.id}`}
          className="mt-1 flex flex-col gap-1"
        >
          {group.items.map((item) => {
            const active = isNavActive(item, pathname)
            return (
              <Link
                key={item.key}
                href={item.href}
                aria-current={active ? (pathname === item.href ? "page" : "location") : undefined}
                onClick={onSelect}
                className={cn(
                  "flex min-h-11 items-center rounded-md px-3 py-2 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  active
                    ? "bg-accent text-accent-foreground"
                    : "hover:bg-accent hover:text-accent-foreground",
                )}
              >
                {t(item.labelKey as never)}{item.key === "items" && <PendingBadge />}
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
