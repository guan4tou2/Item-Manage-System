"use client"

import { useSyncExternalStore } from "react"

const subscribe = () => () => {}

/** 伺服器輸出與 hydration 完成前是 false，之後是 true。 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, () => true, () => false)
}
