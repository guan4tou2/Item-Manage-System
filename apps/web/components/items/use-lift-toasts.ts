"use client"

import { useEffect } from "react"

const DESKTOP = "(min-width: 1024px)"

/**
 * 頁面有貼在底部的工具列（表單的送出列、批次工具列）時，把 toast 往上移到工具列上方。
 *
 * toast 的位置由 `:root` 的 `--ims-toast-bottom` 決定（globals.css）；工具列出現的期間在
 * `<html>` 上覆寫它，離開時還原。`mobile` 是 lg 以下的值（要含底欄與安全區），`desktop` 是 lg 以上的值。
 */
export function useLiftToasts(active: boolean, mobile: string, desktop: string): void {
  useEffect(() => {
    if (!active) return
    const root = document.documentElement
    const query = window.matchMedia?.(DESKTOP)
    const apply = () => root.style.setProperty("--ims-toast-bottom", query?.matches ? desktop : mobile)
    apply()
    query?.addEventListener("change", apply)
    return () => {
      query?.removeEventListener("change", apply)
      root.style.removeProperty("--ims-toast-bottom")
    }
  }, [active, mobile, desktop])
}
