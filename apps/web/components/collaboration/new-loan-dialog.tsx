'use client'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useCreateLoan } from '@/lib/hooks/use-loans'
import type { LoanCreateBody } from '@/lib/api/loans'

export function NewLoanDialog({ itemId, available = 1 }: { itemId: string; available?: number }) {
  const t = useTranslations()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'user' | 'label'>('label')
  const [user, setUser] = useState('')
  const [label, setLabel] = useState('')
  const [date, setDate] = useState('')
  const [notes, setNotes] = useState('')
  const [qty, setQty] = useState('1')
  const create = useCreateLoan(itemId)

  const submit = async () => {
    const body: LoanCreateBody = {
      quantity: Number(qty),
      borrower_username: mode === 'user' && user.trim() ? user.trim() : null,
      borrower_label: mode === 'label' && label.trim() ? label.trim() : null,
      expected_return: date || null,
      notes: notes || null,
    }
    try {
      await create.mutateAsync(body)
    } catch {
      return
    }
    setQty('1')
    setOpen(false)
    setUser('')
    setLabel('')
    setDate('')
    setNotes('')
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {/* 物品頁的主要動作是取用與補貨；借出用次要樣式 */}
        <Button size="sm" variant="outline">{t('collab.loan.actions.new')}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('collab.loan.new.title')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <label>
            {t('living.loanQty')}
            <Input
              type="number"
              min={1}
              max={available}
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
          </label>
          {create.isError && (
            <p role="alert" className="text-destructive">
              {t('living.loanFailed')}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={mode === 'user' ? 'default' : 'outline'}
              onClick={() => setMode('user')}
            >
              {t('collab.loan.new.modeUser')}
            </Button>
            <Button
              size="sm"
              variant={mode === 'label' ? 'default' : 'outline'}
              onClick={() => setMode('label')}
            >
              {t('collab.loan.new.modeLabel')}
            </Button>
          </div>
          {mode === 'user' ? (
            <div className="space-y-1">
              <Label htmlFor="loan-user">{t('collab.loan.new.borrowerUser')}</Label>
              <Input id="loan-user" value={user} onChange={(e) => setUser(e.target.value)} />
            </div>
          ) : (
            <div className="space-y-1">
              <Label htmlFor="loan-label">{t('collab.loan.new.borrowerLabel')}</Label>
              <Input id="loan-label" value={label} onChange={(e) => setLabel(e.target.value)} />
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="loan-date">{t('collab.loan.new.expectedReturn')}</Label>
            <Input
              id="loan-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="loan-notes">{t('collab.loan.new.notes')}</Label>
            <Textarea
              id="loan-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t('lists.new.cancel')}
          </Button>
          <Button
            onClick={submit}
            disabled={
              !Number.isInteger(Number(qty)) ||
              Number(qty) < 1 ||
              Number(qty) > available ||
              create.isPending ||
              (mode === 'user' ? !user.trim() : !label.trim())
            }
          >
            {t('collab.loan.new.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
