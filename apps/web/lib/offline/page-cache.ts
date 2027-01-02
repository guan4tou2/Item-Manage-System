/**
 * 請 service worker 先存好一個頁面，離線存檔後才到得了。
 *
 * 離線新增、修改或刪除之後，待同步的內容列在物品清單。路由預先載入的頁面會過期，也可能還沒載完；
 * 那時 Next 會改成整頁載入，service worker 沒有這一頁就只能顯示「連不上伺服器」，
 * 看起來像是剛才的內容沒存到。
 *
 * 沒有 service worker（開發模式、不支援、註冊失敗）時什麼都不做。
 */
export async function keepPageOffline(path: string): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return
  try {
    const registration = await navigator.serviceWorker.ready
    registration.active?.postMessage({ type: "CACHE_PAGE", path })
  } catch {
    // 沒存到只是離線時開不了這一頁
  }
}
