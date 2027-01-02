'use client'

import { useQuery } from '@tanstack/react-query'
import { formatQuantity } from '@/lib/format/quantity'
import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { BlockEmpty, BlockError, BlockLoading } from '@/components/common/block-state'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { listDuplicates } from '@/lib/api/consolidate'
import { useAuthStore } from '@/lib/auth/auth-store'
import { useAccessToken } from '@/lib/auth/use-auth'

/** 可能重複的物品：從物品頁的「更多」選單開啟，開啟時才查詢。 */
export function DuplicateReview({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations('consolidate')
  const token = useAccessToken()
  const user = useAuthStore((state) => state.user?.id)
  const duplicates = useQuery({
    queryKey: ['consolidate', 'duplicates', user],
    queryFn: () => listDuplicates(token),
    enabled: open && !!token,
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('duplicates')}</DialogTitle>
        </DialogHeader>
        {duplicates.isPending ? (
          <BlockLoading rows={3} />
        ) : duplicates.isError ? (
          <BlockError error={duplicates.error} onRetry={() => void duplicates.refetch()} retrying={duplicates.isFetching} />
        ) : duplicates.data.length === 0 ? (
          <BlockEmpty>{t('noDuplicates')}</BlockEmpty>
        ) : (
          <ul className="divide-y text-sm">
            {duplicates.data.map(({ first, second, reason }) => (
              <li className="py-2" key={`${first.id}-${second.id}`}>
                <p className="text-xs text-muted-foreground">{t(`match.${reason}`)}</p>
                {[first, second].map((item) => (
                  <Link
                    key={item.id}
                    href={`/items/${item.id}#item-consolidation`}
                    className="flex min-h-11 items-center justify-between gap-3 rounded-sm font-medium underline-offset-4 [overflow-wrap:anywhere] hover:underline"
                  >
                    <span className="min-w-0">{item.name}</span>
                    <span className="shrink-0 font-normal tabular-nums text-muted-foreground">
                      {formatQuantity(item.quantity, item.unit)}
                    </span>
                  </Link>
                ))}
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
