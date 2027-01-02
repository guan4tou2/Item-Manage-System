"use client"

import { useEffect, useState } from "react"

/** 低於這個高度的差距當成網址列收合，不算螢幕鍵盤。 */
const KEYBOARD_MIN = 120

/**
 * 螢幕鍵盤蓋住版面底部的高度（px）；沒有鍵盤時為 0。
 *
 * iOS 與新版 Android Chrome 叫出鍵盤時只縮小 visual viewport，`position: sticky/fixed`
 * 的底部工具列會留在鍵盤後面。把這個值設成工具列的 `bottom`，送出按鈕就會貼在鍵盤上緣
 * （DESIGN §7.1：鍵盤不得蓋住送出按鈕）。
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const update = () => {
      const hidden = Math.round(window.innerHeight - viewport.height - viewport.offsetTop)
      setInset(hidden >= KEYBOARD_MIN ? hidden : 0)
    }
    update()
    viewport.addEventListener("resize", update)
    viewport.addEventListener("scroll", update)
    return () => {
      viewport.removeEventListener("resize", update)
      viewport.removeEventListener("scroll", update)
    }
  }, [])
  return inset
}
