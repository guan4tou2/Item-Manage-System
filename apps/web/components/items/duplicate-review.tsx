'use client'

import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { listDuplicates } from '@/lib/api/consolidate'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useAccessToken } from '@/lib/auth/use-auth'

export function DuplicateReview() {
  const t = useTranslations('consolidate')
  const token = useAccessToken()
  const user = useAuthStore((state) => state.user?.id)
  const [open, setOpen] = useState(false)
  const duplicates = useQuery({
    queryKey: ['consolidate', 'duplicates', user],
    queryFn: () => listDuplicates(token),
    enabled: open && !!token,
  })
  return (
    <details className="rounded-lg border p-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">{t('duplicates')}</summary>
      {open && (
        <div className="text-sm">
          {duplicates.isPending && <p role="status" className="text-muted-foreground">{t('loading')}</p>}
          {duplicates.isError && (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-destructive">{t('loadFailed')}</p>
              <Button variant="ghost" onClick={() => void duplicates.refetch()}>{t('retry')}</Button>
            </div>
          )}
          {duplicates.data?.length === 0 && <p className="text-muted-foreground">{t('noDuplicates')}</p>}
          {duplicates.data && (
            <ul className="divide-y">
              {duplicates.data.map(({ first, second, reason }) => (
                <li className="flex flex-wrap items-center gap-x-3 py-1" key={`${first.id}-${second.id}`}>
                  <span className="text-muted-foreground">{t(`match.${reason}`)}</span>
                  {[first, second].map((item) => (
                    <Link key={item.id} href={`/items/${item.id}#item-consolidation`}
                      className="inline-flex min-h-11 max-w-full items-center font-medium text-primary underline-offset-4 [overflow-wrap:anywhere] hover:underline">
                      {item.name} · {item.quantity} {item.unit}
                    </Link>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </details>
  )
}
