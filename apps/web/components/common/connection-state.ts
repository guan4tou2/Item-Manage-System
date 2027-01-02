import { create } from 'zustand'

/**
 * 頁面頂端是否正顯示「全部重試」。由 `ConnectionBanner` 寫入，`BlockError` 讀取：
 * 顯示時各區塊只留一句安靜的說明，不再各放一顆「重試」（RO-31）。
 * 外框以外的頁面（登入、公開清單）沒有橫幅，一直是 false，區塊照常有自己的重試。
 */
export const useConnectionBanner = create<{ shown: boolean }>(() => ({ shown: false }))
