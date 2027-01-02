/** 離開本站的頂層導覽（前往外部登入頁）。獨立成模組，測試時可以替換。 */
export function leaveTo(url: string): void {
  window.location.assign(url)
}
