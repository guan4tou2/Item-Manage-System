import { redirect } from "next/navigation"

/**
 * 站台根路徑不是介紹頁：已登入者由 `proxy.ts` 導到首頁（`/dashboard`），
 * 其餘的人直接到登入頁（DESIGN.md §2.1、檢核表 SLOP-13）。
 */
export default function RootPage() {
  redirect("/login")
}
