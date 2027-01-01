'use client'

import { Boxes, ClipboardCheck, House, ScanLine, ShoppingBasket } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'

import { cn } from '@/lib/utils'

const destinations = [
  ['dashboard', House],
  ['items', Boxes],
  ['scan', ScanLine],
  ['shopping', ShoppingBasket],
  ['home', ClipboardCheck],
] as const

export function MobileBar() {
  const path = usePathname()
  const t = useTranslations()
  return (
    <nav
      aria-label={t('home.navLabel')}
      className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t bg-card pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden"
    >
      {destinations.map(([key, Icon]) => {
        const href = `/${key}` as const
        const active = path === href || path.startsWith(href + '/')
        return (
          <Link
            key={key}
            href={href}
            aria-current={active ? 'page' : undefined}
            aria-label={key === 'scan' ? t('scan.fabAria') : undefined}
            className={cn(
              'ims-nav-label relative flex min-h-16 min-w-12 flex-col items-center justify-center gap-1 text-xs font-medium hover:bg-accent',
              active ? 'font-semibold text-primary before:absolute before:inset-x-1/4 before:top-0 before:h-[3px] before:rounded-b-full before:bg-primary' : 'text-muted-foreground',
            )}
          >
            <Icon aria-hidden className="size-5" />
            {t(`home.${key}`)}
          </Link>
        )
      })}
    </nav>
  )
}
