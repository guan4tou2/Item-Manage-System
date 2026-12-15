import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import { cn } from '@/lib/utils'

type SectionProps = ComponentPropsWithoutRef<'section'>
const widths = { wide: 'max-w-7xl', reading: 'max-w-5xl', form: 'max-w-3xl' }

export function PageFrame({
  width = 'wide',
  className,
  ...props
}: SectionProps & { width?: keyof typeof widths }) {
  return (
    <section
      className={cn(
        'ims-page mx-auto space-y-4 w-full min-w-0 p-4 sm:space-y-6 sm:p-6 print:max-w-none print:p-0',
        widths[width],
        className,
      )}
      {...props}
    />
  )
}

export function PageTitle({ className, ...props }: ComponentPropsWithoutRef<'h1'>) {
  return (
    <h1
      className={cn(
        'min-w-0 text-2xl leading-snug font-semibold tracking-tight [overflow-wrap:anywhere]',
        className,
      )}
      {...props}
    />
  )
}

export function PageHeading({
  title,
  description,
  children,
}: {
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="space-y-1 min-w-0">
        <PageTitle>{title}</PageTitle>
        {description && (
          <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">{description}</p>
        )}
      </div>
      {children && <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}
