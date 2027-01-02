"use client"

import { useTranslations } from "next-intl"

import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { GroupSummary } from "@/lib/api/groups"
import { useHouseholdSharing, type HouseholdSharing } from "@/lib/hooks/use-household-sharing"
import { cn } from "@/lib/utils"

type Translate = ReturnType<typeof useTranslations>

const ONLY_ME = "private"

/** 位置／分類 API 把原因放在 `detail.code`，有些帶額外欄位（`items`、`name`）。 */
export function errorDetail(error: unknown): { code?: string; items?: number } {
  const detail = (error as { body?: { detail?: unknown } })?.body?.detail
  if (typeof detail === "string") return { code: detail }
  if (detail && typeof detail === "object" && "code" in detail) {
    const { code, items } = detail as { code: unknown; items?: unknown }
    return { code: String(code), items: typeof items === "number" ? items : undefined }
  }
  return {}
}

/** 家庭共用相關的拒絕原因；不是這一類時回傳 undefined，由呼叫端用原本的訊息。 */
export function sharingError(t: Translate, error: unknown): string | undefined {
  const { code, items } = errorDetail(error)
  switch (code) {
    case "in_use_by_members":
      return t("taxonomy.sharing.errors.inUse", { count: items ?? 1 })
    case "owner_only":
      return t("taxonomy.sharing.errors.ownerOnly")
    case "location_read_only":
    case "category_read_only":
      return t("taxonomy.sharing.errors.readOnly")
    case "cross_tree_move":
      return t("taxonomy.sharing.errors.crossTree")
    case "not_root":
    case "household_mismatch":
      return t("taxonomy.sharing.errors.notRoot")
    default:
      return undefined
  }
}

interface SharedNode {
  parent_id?: number | null
  parentId?: number | null
  owner_id?: string | null
  household_id?: string | null
}

/** 最上層節點旁的標示：自己共用的寫「家庭共用」，家人共用的寫是誰的。 */
export function sharedLabel(t: Translate, sharing: HouseholdSharing, node: SharedNode): string | undefined {
  const parent = node.parent_id ?? node.parentId ?? null
  if (parent !== null || !node.household_id) return undefined
  if (!node.owner_id || node.owner_id === sharing.me) return t("taxonomy.sharing.shared")
  const owner = sharing.memberName(node.owner_id)
  return owner ? t("taxonomy.sharing.sharedBy", { owner }) : t("taxonomy.sharing.shared")
}

/**
 * 選位置、分類時的共用標示，文字與管理頁相同（N-03）：兩棵同名的樹靠它分辨。
 * 下層的節點標示它所屬那棵樹的共用範圍；沒有共用的節點不顯示，也不多讀任何資料。
 */
export function SharedMark({ node, className }: { node?: SharedNode | null; className?: string }) {
  return node?.household_id ? <SharedMarkText node={node} className={className} /> : null
}

function SharedMarkText({ node, className }: { node: SharedNode; className?: string }) {
  const t = useTranslations()
  const sharing = useHouseholdSharing()
  const label = sharedLabel(t, sharing, { owner_id: node.owner_id, household_id: node.household_id })
  return (
    <span data-testid="shared-mark" className={cn("ml-2 shrink-0 text-xs font-normal text-muted-foreground", className)}>
      {label}
    </span>
  )
}

/**
 * 最上層、而且是自己建立的節點才有的選單項目：與家庭共用／收回共用。
 * 參加多個家庭群組時，每個群組各一項。
 */
export function shareActions(
  t: Translate,
  sharing: HouseholdSharing,
  node: SharedNode,
  onChange: (householdId: string | null) => void,
): { label: string; onSelect: () => void }[] {
  const parent = node.parent_id ?? node.parentId ?? null
  if (parent !== null || (node.owner_id && node.owner_id !== sharing.me)) return []
  if (node.household_id) {
    return [{ label: t("taxonomy.sharing.unshare"), onSelect: () => onChange(null) }]
  }
  if (sharing.writable.length === 1) {
    const only = sharing.writable[0] as GroupSummary
    return [{ label: t("taxonomy.sharing.share"), onSelect: () => onChange(only.id) }]
  }
  return sharing.writable.map((group) => ({
    label: t("taxonomy.sharing.shareWith", { group: group.name }),
    onSelect: () => onChange(group.id),
  }))
}

/** 新增最上層節點時選擇誰看得到；沒有可分享的家庭群組時不顯示。 */
export function ShareScopeField({
  id,
  groups,
  value,
  onChange,
}: {
  id: string
  groups: GroupSummary[]
  value: string | null
  onChange: (householdId: string | null) => void
}) {
  const t = useTranslations()
  if (groups.length === 0) return null
  if (groups.length === 1) {
    const only = groups[0] as GroupSummary
    return (
      <div className="flex min-h-11 items-center gap-2">
        <Checkbox
          id={id}
          checked={value === only.id}
          onCheckedChange={(checked) => onChange(checked === true ? only.id : null)}
        />
        <Label htmlFor={id} className="font-normal">
          {t("taxonomy.sharing.share")}
        </Label>
      </div>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Label htmlFor={id} className="font-normal">
        {t("taxonomy.sharing.scopeLabel")}
      </Label>
      <Select value={value ?? ONLY_ME} onValueChange={(next) => onChange(next === ONLY_ME ? null : next)}>
        <SelectTrigger id={id} className="w-auto min-w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ONLY_ME}>{t("taxonomy.sharing.onlyMe")}</SelectItem>
          {groups.map((group) => (
            <SelectItem key={group.id} value={group.id}>
              {t("taxonomy.sharing.shareWith", { group: group.name })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
