"use client"

import { useEffect, type RefObject } from "react"

const DESKTOP = "(min-width: 1024px)"

/**
 * 表單的送出列會隨捲動停在不同高度（捲到底時在頁尾留白上方），所以量它現在的位置，
 * 讓 toast 一直在它上方，或完全在它下方，不會蓋住按鈕。
 *
 * toast 的位置由 `:root` 的 `--ims-toast-bottom` 決定（globals.css）；工具列出現的期間在
 * `<html>` 上覆寫它，離開時還原。
 */
export function useToastsClearOf(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const bar = ref.current
    if (!bar) return
    const root = document.documentElement
    const query = window.matchMedia?.(DESKTOP)
    let frame = 0
    const apply = () => {
      frame = 0
      const rem = Number.parseFloat(getComputedStyle(root).fontSize) || 16
      const { top, bottom } = bar.getBoundingClientRect()
      const height = window.innerHeight
      // 與 globals.css 的 --ims-page-end 相同：下方有這麼多空間時，預設位置就不會碰到送出列
      const room = (query?.matches ? 5 : 9) * rem
      if (height - bottom >= room || top >= height) root.style.removeProperty("--ims-toast-bottom")
      else root.style.setProperty("--ims-toast-bottom", `${Math.ceil(height - top) + 12}px`)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply)
    }
    apply()
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule)
    observer?.observe(document.body)
    observer?.observe(bar)
    window.addEventListener("scroll", schedule, { passive: true })
    window.addEventListener("resize", schedule)
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
      root.style.removeProperty("--ims-toast-bottom")
    }
  }, [ref])
}

/** 固定在底部、位置不會變的工具列：直接給定 toast 的高度。 */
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
