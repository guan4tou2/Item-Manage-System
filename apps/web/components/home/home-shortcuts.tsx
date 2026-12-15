'use client'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useOrder } from './device'
export function HomeShortcuts({ selected }: { selected?: string }) {
  const t = useTranslations('living')
  const { arranged } = useOrder()
  return (
    <nav aria-label={t('tools')} className="flex flex-wrap gap-x-1 border-b text-sm">
      {[...arranged, 'settings' as const].map((k) => (
        <Link
          href={`/home?tab=${k}`}
          aria-current={k === selected ? 'page' : undefined}
          className="inline-flex min-h-11 min-w-11 items-center justify-center border-b-2 border-transparent px-2 font-medium text-muted-foreground transition-colors duration-150 hover:border-border hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:border-primary aria-[current=page]:text-primary motion-reduce:transition-none sm:px-4"
          key={k}
        >
          {t(k)}
        </Link>
      ))}
    </nav>
  )
}
