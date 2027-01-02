"use client"

import { useQuery } from "@tanstack/react-query"
import { MoreHorizontal } from "lucide-react"
import { useTranslations } from "next-intl"
import { useMemo, useRef, useState, type ReactNode } from "react"
import { toast } from "sonner"

import { BlockError, BlockLoading } from "@/components/common/block-state"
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { CategoryTreeNode } from "@/lib/api/categories"
import { listItems } from "@/lib/api/items"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useReadOnly } from "@/lib/auth/use-readonly"
import {
  useCategories,
  useCreateCategory,
  useDeleteCategory,
  useUpdateCategory,
} from "@/lib/hooks/use-categories"
import { useFamilyScope } from "@/lib/hooks/use-family-scope"
import { useHouseholdSharing } from "@/lib/hooks/use-household-sharing"
import { rowMenuTrigger, useReturnFocus } from "@/lib/hooks/use-return-focus"

import { errorDetail, shareActions, SharedMark, sharedLabel, ShareScopeField, sharingError } from "./sharing"

interface Row {
  id: number
  name: string
  depth: number
  parentId: number | null
  /** 由最上層到自己的名稱。 */
  trail: string[]
  childCount: number
  /** 自己與所有下層的 id：搬移時不能選。 */
  subtree: Set<number>
  /** 這棵樹的擁有者與共用的家庭群組；下層跟著最上層。 */
  owner_id: string | null
  household_id: string | null
  /** 伺服器判斷目前使用者能不能改。 */
  canEdit: boolean
}

function flatten(nodes: CategoryTreeNode[], depth = 0, trail: string[] = []): Row[] {
  const rows: Row[] = []
  for (const node of nodes) {
    const children = flatten(node.children ?? [], depth + 1, [...trail, node.name])
    rows.push({
      id: node.id,
      name: node.name,
      depth,
      parentId: node.parent_id ?? null,
      trail: [...trail, node.name],
      childCount: (node.children ?? []).length,
      subtree: new Set([node.id, ...children.map((child) => child.id)]),
      owner_id: node.owner_id ?? null,
      household_id: node.household_id ?? null,
      canEdit: node.can_edit,
    })
    rows.push(...children)
  }
  return rows
}

type Mode =
  | { kind: "idle" }
  | { kind: "add"; parentId: number | null; name: string }
  | { kind: "rename"; id: number; name: string }
  | { kind: "move"; id: number; parent: string }

const TOP = "top"

/** 分類：巢狀清單，行內新增、改名與搬移；刪除前說明物品與子分類會怎樣。 */
export function CategoriesPanel() {
  const t = useTranslations()
  const describe = useApiErrorMessage()
  const readOnly = useReadOnly()
  const scope = useFamilyScope()
  const sharing = useHouseholdSharing()
  /** 新增最上層分類時的共用對象；undefined 表示還沒選，用預設（擁有者或管理員預設與家庭共用）。 */
  const [chosenHousehold, setNewHousehold] = useState<string | null | undefined>(undefined)
  const newHousehold = chosenHousehold === undefined ? sharing.defaultShare : chosenHousehold
  const token = useAccessToken()
  const categories = useCategories()
  const create = useCreateCategory()
  const update = useUpdateCategory()
  const remove = useDeleteCategory()
  const [mode, setMode] = useState<Mode>({ kind: "idle" })
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Row | null>(null)
  const afterMenuClose = useRef<(() => void) | null>(null)
  const returnFocus = useReturnFocus()

  const rows = useMemo(() => flatten(categories.data ?? []), [categories.data])
  const usage = useQuery({
    queryKey: ["items", "category-usage", deleting?.id],
    queryFn: () => listItems({ categoryId: deleting!.id, perPage: 1 }, token),
    enabled: deleting !== null && token !== null,
  })

  const begin = (next: Mode) => {
    setMode(next)
    setError(null)
    if (next.kind !== "add") setNewHousehold(undefined)
  }
  /** 家庭共用相關的拒絕原因優先；同名由伺服器擋下時用同一句話。 */
  const failure = (err: unknown, fallback: string, name: string) => {
    const shared = sharingError(t, err)
    if (shared) return shared
    const { code } = errorDetail(err)
    if (code === "duplicate_name") return t("taxonomy.categories.duplicate", { name })
    // 家庭共用的分類：還有物品或子分類時不能刪，最上層只有擁有者或管理員能刪
    if (code === "has_items" || code === "has_children") return t("taxonomy.categories.errors.sharedNotEmpty", { name })
    if (code === "owner_or_admin_only") return t("taxonomy.categories.errors.ownerOrAdminOnly")
    return describe(err, fallback)
  }
  const idle = () => begin({ kind: "idle" })
  /**
   * 同一層出現兩個同名分類只會讓人選錯，送出前先擋下。
   * 最上層只比對自己的：家人共用的同名分類是另一棵樹，不妨礙自己建一個。
   */
  const taken = (name: string, parentId: number | null, exceptId?: number) =>
    rows.some(
      (row) =>
        row.parentId === parentId &&
        row.id !== exceptId &&
        row.name.toLowerCase() === name.toLowerCase() &&
        (parentId !== null || row.owner_id === null || row.owner_id === sharing.me),
    )

  async function submitAdd() {
    if (mode.kind !== "add" || create.isPending) return
    const name = mode.name.trim()
    if (!name) return
    if (taken(name, mode.parentId)) return setError(t("taxonomy.categories.duplicate", { name }))
    try {
      await create.mutateAsync({
        name,
        parent_id: mode.parentId,
        // 共用範圍只設在最上層，底下各層跟著它
        // 一律明確送出：省略時伺服器會套用自己的預設，「只有自己」就存不成
          ...(mode.parentId === null ? { household_id: newHousehold } : {}),
      })
      // 留在新增狀態，可以連續輸入同一層的下一個分類。
      begin({ kind: "add", parentId: mode.parentId, name: "" })
    } catch (err) {
      setError(failure(err, t("taxonomy.categories.createFailed"), name))
    }
  }

  async function submitRename() {
    if (mode.kind !== "rename" || update.isPending) return
    const name = mode.name.trim()
    const row = rows.find((item) => item.id === mode.id)
    if (!row || !name || name === row.name) return idle()
    if (taken(name, row.parentId, row.id)) return setError(t("taxonomy.categories.duplicate", { name }))
    try {
      await update.mutateAsync({ id: row.id, body: { name } })
      idle()
    } catch (err) {
      setError(failure(err, t("taxonomy.categories.renameFailed"), name))
    }
  }

  async function submitMove() {
    if (mode.kind !== "move" || update.isPending) return
    const row = rows.find((item) => item.id === mode.id)
    if (!row) return idle()
    const parentId = mode.parent === TOP ? null : Number(mode.parent)
    if (parentId === row.parentId) return idle()
    if (taken(row.name, parentId, row.id)) {
      return setError(t("taxonomy.categories.duplicate", { name: row.name }))
    }
    try {
      await update.mutateAsync({ id: row.id, body: { parent_id: parentId } })
      const target = rows.find((item) => item.id === parentId)
      toast.success(
        target
          ? t("taxonomy.categories.moved", { name: row.name, target: target.trail.join(" › ") })
          : t("taxonomy.categories.movedToTop", { name: row.name }),
      )
      idle()
    } catch (err) {
      setError(failure(err, t("taxonomy.categories.moveFailed"), row.name))
    }
  }

  function confirmDelete() {
    if (!deleting) return
    const target = deleting
    remove.mutate(target.id, {
      onSuccess: () => {
        toast.success(t("taxonomy.categories.deleted", { name: target.name }))
        setDeleting(null)
      },
      onError: (err) => toast.error(failure(err, t("taxonomy.categories.deleteFailed"), target.name)),
    })
  }

  // 在家庭群組裡才需要說明：分類預設是自己的，最上層設為共用後家人才看得到（沒有自動合併）
  const scopeNote = scope.memberOf || scope.owned ? t("taxonomy.scope.family") : null

  /** 與家庭共用／收回共用：設在最上層，整棵樹一起變。 */
  const setHousehold = async (row: Row, householdId: string | null) => {
    try {
      await update.mutateAsync({ id: row.id, body: { household_id: householdId } })
      toast.success(t(householdId ? "taxonomy.sharing.sharedToast" : "taxonomy.sharing.unsharedToast", { name: row.name }))
    } catch (err) {
      toast.error(failure(err, t("taxonomy.sharing.errors.failed"), row.name))
    }
  }
  const shareField = (
    <ShareScopeField
      id="category-add-share"
      groups={sharing.writable}
      value={newHousehold}
      onChange={setNewHousehold}
    />
  )

  const inlineForm = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    onSubmit: () => void,
    submitLabel: string,
    pending: boolean,
    depth: number,
    extra?: ReactNode,
  ) => (
    <form method="post"
      className="space-y-1 py-1.5"
      style={{ paddingInlineStart: `min(40%, ${depth * 20}px)` }}
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          autoFocus
          className="min-w-40 flex-1"
          value={value}
          aria-label={label}
          placeholder={label}
          aria-invalid={error ? true : undefined}
          onChange={(event) => {
            onChange(event.target.value)
            setError(null)
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") idle()
          }}
        />
        <Button type="submit" size="sm" disabled={pending || !value.trim()}>
          {submitLabel}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={idle}>
          {t("taxonomy.cancel")}
        </Button>
      </div>
      {extra}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  )

  if (categories.isLoading) return <BlockLoading rows={4} />
  if (categories.isError) {
    return (
      <BlockError
        error={categories.error}
        onRetry={() => void categories.refetch()}
        retrying={categories.isFetching}
      />
    )
  }

  const addingTop = mode.kind === "add" && mode.parentId === null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="max-w-measure space-y-1 text-sm text-muted-foreground">
          {scopeNote ? <p>{scopeNote}</p> : null}
          {readOnly ? <p>{t("taxonomy.readOnly")}</p> : null}
        </div>
        {readOnly || rows.length === 0 ? null : (
          <Button type="button" onClick={() => begin({ kind: "add", parentId: null, name: "" })}>
            {t("taxonomy.categories.add")}
          </Button>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="max-w-measure space-y-2">
          <p className="text-sm text-muted-foreground">
            {readOnly ? t("taxonomy.categories.emptyReadOnly") : t("taxonomy.categories.empty")}
          </p>
          {readOnly
            ? null
            : inlineForm(
                t("taxonomy.categories.name"),
                mode.kind === "add" ? mode.name : "",
                (name) => setMode({ kind: "add", parentId: null, name }),
                () => void submitAdd(),
                t("taxonomy.categories.addSubmit"),
                create.isPending,
                0,
                shareField,
              )}
        </div>
      ) : (
        <ul className="divide-y border-y" aria-label={t("taxonomy.tabs.categories")}>
          {addingTop ? (
            <li>
              {inlineForm(
                t("taxonomy.categories.name"),
                mode.name,
                (name) => setMode({ kind: "add", parentId: null, name }),
                () => void submitAdd(),
                t("taxonomy.categories.addSubmit"),
                create.isPending,
                0,
                shareField,
              )}
            </li>
          ) : null}
          {rows.map((row) => (
            <li key={row.id}>
              {mode.kind === "rename" && mode.id === row.id ? (
                inlineForm(
                  t("taxonomy.categories.renameLabel", { name: row.name }),
                  mode.name,
                  (name) => setMode({ kind: "rename", id: row.id, name }),
                  () => void submitRename(),
                  t("taxonomy.save"),
                  update.isPending,
                  row.depth,
                )
              ) : (
                <div
                  className="flex min-h-11 items-center gap-2"
                  style={{ paddingInlineStart: `min(40%, ${row.depth * 20}px)` }}
                >
                  <span className="min-w-0 flex-1 py-1.5 text-sm [overflow-wrap:anywhere]">{row.name}</span>
                  {sharedLabel(t, sharing, row) ? (
                    <span data-testid="shared-mark" className="shrink-0 text-xs text-muted-foreground">
                      {sharedLabel(t, sharing, row)}
                    </span>
                  ) : null}
                  {readOnly || !row.canEdit ? null : (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="hit-area h-8 w-8 shrink-0 [--hit-x:6px] [--hit-y:6px]"
                          aria-label={t("taxonomy.moreActions", { name: row.name })}
                          data-row-menu={`category-${row.id}`}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        onCloseAutoFocus={(event) => {
                          const next = afterMenuClose.current
                          if (!next) return
                          event.preventDefault()
                          afterMenuClose.current = null
                          next()
                        }}
                      >
                        <DropdownMenuItem
                          onSelect={() => {
                            afterMenuClose.current = () => begin({ kind: "add", parentId: row.id, name: "" })
                          }}
                        >
                          {t("taxonomy.categories.addChild")}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => {
                            afterMenuClose.current = () => begin({ kind: "rename", id: row.id, name: row.name })
                          }}
                        >
                          {t("taxonomy.rename")}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => {
                            afterMenuClose.current = () =>
                              begin({
                                kind: "move",
                                id: row.id,
                                parent: row.parentId === null ? TOP : String(row.parentId),
                              })
                          }}
                        >
                          {t("taxonomy.categories.moveTo")}
                        </DropdownMenuItem>
                        {shareActions(t, sharing, row, (next) => void setHousehold(row, next)).map((action) => (
                          <DropdownMenuItem key={action.label} onSelect={action.onSelect}>
                            {action.label}
                          </DropdownMenuItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onSelect={() => {
                            returnFocus.remember(rowMenuTrigger("category", row.id))
                            setDeleting(row)
                          }}
                        >
                          {t("taxonomy.delete")}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              )}

              {mode.kind === "move" && mode.id === row.id ? (
                <form method="post"
                  className="space-y-1 pb-2"
                  style={{ paddingInlineStart: `min(40%, ${row.depth * 20}px)` }}
                  onSubmit={(event) => {
                    event.preventDefault()
                    void submitMove()
                  }}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={mode.parent}
                      onValueChange={(parent) => {
                        setMode({ kind: "move", id: row.id, parent })
                        setError(null)
                      }}
                    >
                      <SelectTrigger
                        className="min-w-40 flex-1"
                        aria-label={t("taxonomy.categories.moveLabel", { name: row.name })}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={TOP}>{t("taxonomy.categories.noParent")}</SelectItem>
                        {rows
                          // 不同人建立的樹不能互相搬移，也不能搬進自己不能改的分類
                          .filter(
                            (candidate) =>
                              !row.subtree.has(candidate.id) &&
                              candidate.canEdit &&
                              candidate.owner_id === row.owner_id,
                          )
                          .map((candidate) => (
                            <SelectItem key={candidate.id} value={String(candidate.id)}>
                              {candidate.trail.join(" › ")}
                              <SharedMark node={candidate} />
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                    <Button type="submit" size="sm" disabled={update.isPending}>
                      {t("taxonomy.categories.moveSubmit")}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={idle}>
                      {t("taxonomy.cancel")}
                    </Button>
                  </div>
                  {error ? (
                    <p role="alert" className="text-xs text-destructive">
                      {error}
                    </p>
                  ) : null}
                </form>
              ) : null}

              {mode.kind === "add" && mode.parentId === row.id
                ? inlineForm(
                    t("taxonomy.categories.childName", { name: row.name }),
                    mode.name,
                    (name) => setMode({ kind: "add", parentId: row.id, name }),
                    () => void submitAdd(),
                    t("taxonomy.categories.addSubmit"),
                    create.isPending,
                    row.depth + 1,
                  )
                : null}
            </li>
          ))}
        </ul>
      )}

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
      >
        <AlertDialogContent onCloseAutoFocus={returnFocus.onCloseAutoFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("taxonomy.categories.deleteTitle", { name: deleting?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {usage.isSuccess
                ? usage.data.total > 0
                  ? t("taxonomy.categories.deleteItems", { count: usage.data.total })
                  : t("taxonomy.categories.deleteNoItems")
                : t("taxonomy.categories.deleteItemsUnknown")}
              {deleting && deleting.childCount > 0
                ? t("taxonomy.categories.deleteChildren", { count: deleting.childCount })
                : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("taxonomy.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={(event) => {
                event.preventDefault()
                confirmDelete()
              }}
            >
              {t("taxonomy.categories.deleteAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
