'use client'
import { useAvailability } from '@/lib/hooks/use-availability'
import { useTranslations } from 'next-intl'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { NewLoanDialog } from '@/components/collaboration/new-loan-dialog'
import { useDeleteLoan, useLoans, useReturnLoan } from '@/lib/hooks/use-loans'

export function LoanCard({ itemId, quantity = 1, canDeleteRecords = true }: {
  itemId: string
  quantity?: number
  /** 刪除借用紀錄只有物品擁有者可以；家庭的編輯者只能借出與歸還。 */
  canDeleteRecords?: boolean
}) {
  const t = useTranslations()
  const { data } = useLoans(itemId)
  const ret = useReturnLoan(itemId)
  const del = useDeleteLoan(itemId)
  const stock = useAvailability(itemId)
  const all = data ?? []
  const active = all.filter((l) => l.returned_at === null)
  const available =
    stock.data?.available ??
    quantity - active.reduce((a, l) => a + (l.quantity ?? 1) - (l.returned_quantity ?? 0), 0)
  const history = all.filter((l) => l.returned_at !== null)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('collab.loan.card.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p>{t('living.available', { n: Math.max(0, available) })}</p>
        {active.map((loan) => {
          const left = (loan.quantity ?? 1) - (loan.returned_quantity ?? 0)
          return (
            <form
              key={loan.id}
              className="space-y-2 border-t py-3"
              onSubmit={(e) => {
                e.preventDefault()
                ret.mutate({
                  id: loan.id,
                  quantity: Number(new FormData(e.currentTarget).get('qty')),
                })
              }}
            >
              <p className="font-medium">
                {loan.borrower_username ?? loan.borrower_label} ·{' '}
                {t('living.outstanding', { left, total: loan.quantity ?? 1 })}
              </p>
              {loan.expected_return && (
                <p>{t('collab.loan.card.expectedReturn', { date: loan.expected_return })}</p>
              )}
              {loan.notes && <p>{loan.notes}</p>}
              <div className="flex flex-wrap items-end gap-2">
                <label>
                  {t('living.returnQty')}
                  <Input
                    className="w-28"
                    name="qty"
                    type="number"
                    min={1}
                    max={left}
                    defaultValue={left}
                    key={left}
                    required
                  />
                </label>
                <Button type="submit" disabled={ret.isPending}>
                  {t('collab.loan.actions.return')}
                </Button>
              </div>
            </form>
          )
        })}
        {ret.isError && <p role="alert">{t('living.loanFailed')}</p>}
        {history.length > 0 ? (
          <details>
            <summary className="cursor-pointer text-muted-foreground">
              {t('collab.loan.card.history')} ({history.length})
            </summary>
            <ul className="space-y-1 mt-2">
              {history.map((l) => (
                <li key={l.id} className="flex items-center justify-between">
                  <span>{l.borrower_username ?? l.borrower_label}</span>
                  {canDeleteRecords ? (
                    <Button size="sm" variant="ghost" onClick={() => del.mutate(l.id)}>
                      {t('collab.loan.actions.delete')}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </CardContent>
      <CardFooter className="gap-2">
        {available > 0 && <NewLoanDialog itemId={itemId} available={available} />}
      </CardFooter>
    </Card>
  )
}
