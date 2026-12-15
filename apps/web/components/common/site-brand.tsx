import { useTranslations } from 'next-intl'
import { cn } from '@/lib/utils'

export function SiteBrand({ className }: { className?: string }) {
  const t = useTranslations()
  return (
    <span
      className={cn(
        'inline-flex min-w-0 items-center gap-2.5 align-middle font-semibold tracking-tight',
        className,
      )}
    >
      <svg aria-hidden="true" viewBox="0 0 32 32" className="size-8 shrink-0 text-primary">
        <rect width="32" height="32" rx="9" fill="currentColor" />
        <g
          fill="none"
          stroke="currentColor"
          className="text-primary-foreground"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m6.5 13.5 9.5-8 9.5 8M8.5 13v11.5h15V13M9 16h14M14 19.5h4" />
        </g>
      </svg>
      <span className="truncate">{t('appName')}</span>
    </span>
  )
}
