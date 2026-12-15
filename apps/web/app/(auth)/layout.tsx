import { SiteBrand } from "@/components/common/site-brand"
import type { ReactNode } from "react"

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-canvas px-4 py-8">
      <SiteBrand className="max-w-full text-lg" />
      <section className="w-full max-w-[28rem] rounded-xl border bg-card p-5 text-card-foreground sm:p-8">
        {children}
      </section>
    </main>
  )
}
