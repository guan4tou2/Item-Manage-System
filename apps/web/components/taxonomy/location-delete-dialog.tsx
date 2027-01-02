"use client"

import { useTranslations } from "next-intl"
import { useEffect, useState } from "react"

import { LocationSelect } from "@/components/locations/location-select"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import type { TreeFlatNode } from "@/lib/locations/tree"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  node: TreeFlatNode | null
  /** 直接放在這個位置的物品數。 */
  itemCount: number
  /** 下一層位置的數量。 */
  childCount: number
  /** 把這個位置直接放的物品搬到另一個位置。 */
  onMoveItems?: (targetId: number) => void
  /** 關掉對話框並展開、選到第一個下一層位置。 */
  onShowChildren?: () => void
  onDelete: () => void
  pending?: boolean
  movingItems?: boolean
}

/**
 * 刪除位置。位置裡還有物品或下一層位置時伺服器不會刪，所以先說清楚裡面有什麼、
 * 要怎麼處理（物品可以在這裡直接搬走）；清空之後同一個對話框變成確認刪除。
 */
export function LocationDeleteDialog({
  open,
  onOpenChange,
  node,
  itemCount,
  childCount,
  onMoveItems,
  onShowChildren,
  onDelete,
  pending = false,
  movingItems = false,
}: Props) {
  const t = useTranslations()
  const [target, setTarget] = useState<number | null>(null)
  const nodeId = node?.id ?? null

  useEffect(() => {
    setTarget(null)
  }, [nodeId])

  if (!node) return null
  const blocked = itemCount > 0 || childCount > 0

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {blocked
              ? t("locations.delete.blockedTitle", { name: node.name })
              : t("locations.delete.title", { name: node.name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {blocked
              ? [
                  itemCount > 0 ? t("locations.delete.itemsBody", { count: itemCount }) : null,
                  childCount > 0 ? t("locations.delete.childrenBody", { count: childCount }) : null,
                ]
                  .filter(Boolean)
                  .join("")
              : t("locations.delete.confirm")}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {itemCount > 0 ? (
          <div className="space-y-2">
            <LocationSelect
              value={target}
              onChange={setTarget}
              allowNone={false}
              label={t("locations.delete.targetLabel")}
              testId="delete-move-target"
            />
            <Button
              type="button"
              variant="outline"
              disabled={target === null || target === node.id || movingItems}
              onClick={() => {
                if (target !== null && onMoveItems) onMoveItems(target)
              }}
            >
              {t("locations.delete.moveItems", { count: itemCount })}
            </Button>
          </div>
        ) : null}

        {childCount > 0 && onShowChildren ? (
          <div>
            <Button type="button" variant="outline" onClick={onShowChildren}>
              {t("locations.delete.handleChildren")}
            </Button>
          </div>
        ) : null}

        <AlertDialogFooter>
          <AlertDialogCancel>{blocked ? t("locations.delete.close") : t("locations.cancel")}</AlertDialogCancel>
          {blocked ? null : (
            <AlertDialogAction
              variant="destructive"
              disabled={pending}
              onClick={(event) => {
                // 失敗時留在對話框裡，成功才由呼叫端關閉。
                event.preventDefault()
                onDelete()
              }}
            >
              {t("locations.delete.action")}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
