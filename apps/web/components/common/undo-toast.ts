import { toast } from 'sonner'

/**
 * 可復原的破壞性動作用「復原」toast 取代確認框（DESIGN.md §7.4）。
 * 不可復原的動作仍用 `AlertDialog` 加 `variant="destructive"`。
 *
 * ```ts
 * showUndoToast(t('items.trash.moved', { count }), { undoLabel: t('state.undo'), onUndo: restore })
 * ```
 */
export function showUndoToast(
  message: string,
  options: { undoLabel: string; onUndo: () => void | Promise<void>; durationMs?: number },
): string | number {
  return toast(message, {
    duration: options.durationMs ?? 8000,
    action: { label: options.undoLabel, onClick: () => void options.onUndo() },
  })
}
