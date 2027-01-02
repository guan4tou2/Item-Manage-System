'use client'

import type { ReactNode } from 'react'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'

/**
 * 不可復原動作的確認框（DESIGN.md §7.2、§7.4；稽核 S-11）。
 * 標題寫出對象名稱，內文一到兩句寫後果，確認鍵重複動詞並用 destructive 樣式，初始焦點在「取消」。
 * 可復原的動作不要用這個，改用 `showUndoToast`。
 */
export function ConfirmAction({
  trigger,
  title,
  body,
  confirmLabel,
  cancelLabel,
  onConfirm,
  destructive = true,
}: {
  /** 觸發按鈕（會以 `asChild` 包住）。 */
  trigger: ReactNode
  title: ReactNode
  body: ReactNode
  confirmLabel: ReactNode
  cancelLabel: ReactNode
  onConfirm: () => void
  destructive?: boolean
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction variant={destructive ? 'destructive' : 'default'} onClick={onConfirm}>
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
