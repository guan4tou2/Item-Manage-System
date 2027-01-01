import { ChevronLeft } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'

/**
 * 兩層以上頁面左上的返回連結（DESIGN.md §7.1）：安裝到 iPhone 主畫面後沒有瀏覽器的返回鍵。
 * 文字寫上層頁面的名稱（「物品」「設定」），不寫「返回」。
 */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href as never}
      className="-ml-1 inline-flex min-h-11 items-center gap-1 rounded-sm pr-2 text-sm text-muted-foreground hover:text-foreground print:hidden"
    >
      <ChevronLeft aria-hidden className="size-4 shrink-0" />
      {children}
    </Link>
  )
}
