"use client"

import { useCallback, useRef } from "react"

type Source = HTMLElement | (() => HTMLElement | null) | null

/**
 * 對話框關閉後把焦點放回開啟它的控制項。
 *
 * Radix 的 Dialog／AlertDialog 只會把焦點還給自己的 Trigger；從選單項目或一般按鈕
 * 以 state 開啟時沒有 Trigger，焦點會掉到 body，鍵盤使用者得從頁首重新走一次。
 * 開啟前呼叫 `remember(元素或取得元素的函式)`，並把 `onCloseAutoFocus` 交給內容元件。
 * 元素已經不在頁面上（例如剛被刪除）時不介入。
 */
export function useReturnFocus() {
  const source = useRef<(() => HTMLElement | null) | null>(null)

  const remember = useCallback((from: Source) => {
    source.current = typeof from === "function" ? from : () => from
  }, [])

  const onCloseAutoFocus = useCallback((event: Event) => {
    const element = source.current?.() ?? null
    source.current = null
    if (!element || !element.isConnected) return
    event.preventDefault()
    element.focus()
  }, [])

  return { remember, onCloseAutoFocus }
}

/** 列上「⋯」選單的觸發按鈕；選單項目開啟對話框時，焦點要回到這裡。 */
export function rowMenuTrigger(scope: string, id: string | number): () => HTMLElement | null {
  return () => document.querySelector<HTMLElement>(`[data-row-menu="${scope}-${id}"]`)
}
