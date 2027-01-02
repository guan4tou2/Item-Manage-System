"use client"

import { useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

import { BlockError, BlockLoading } from "@/components/common/block-state"
import { PageHeading } from "@/components/common/page-frame"
import { showUndoToast } from "@/components/common/undo-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { listItems } from "@/lib/api/items"
import { useApiErrorMessage } from "@/lib/api/use-api-error"
import { useAccessToken } from "@/lib/auth/use-auth"
import { useReadOnly } from "@/lib/auth/use-readonly"
import { useFamilyScope } from "@/lib/hooks/use-family-scope"
import { useHouseholdSharing } from "@/lib/hooks/use-household-sharing"
import { useIsMobile } from "@/lib/hooks/use-is-mobile"
import { useBulkUpdateItems } from "@/lib/hooks/use-items"
import {
  useCreateLocation,
  useDeleteLocation,
  useLocationTree,
  useMoveLocation,
  useReorderLocations,
  useUpdateLocation,
} from "@/lib/hooks/use-locations"
import {
  canMove,
  childrenOf,
  flattenTree,
  isDescendant,
  searchNodes,
  type TreeFlatNode,
} from "@/lib/locations/tree"

import { LocationContents } from "./location-contents"
import { LocationDeleteDialog } from "./location-delete-dialog"
import { LocationMoveSheet } from "./location-move-sheet"
import { TreeNodeRow, type DropPosition } from "./location-tree-node"
import { errorDetail, shareActions, sharedLabel, ShareScopeField, sharingError } from "./sharing"

const EXPANDED_KEY = "ims.locations.expanded"
/** 一次輸入多層時的分隔符號：廚房/冰箱/冷凍層。 */
const PATH_SEPARATOR = /[/／>›]/

function readStoredExpanded(): number[] | null {
  try {
    const raw = localStorage.getItem(EXPANDED_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((id): id is number => Number.isInteger(id)) : null
  } catch {
    return null
  }
}

/** 第一次來：展開最上面兩層，看得到「一樓 › 廚房」這種常用的深度。 */
function defaultExpanded(flat: TreeFlatNode[]): number[] {
  const roots = new Set(flat.filter((node) => node.parent_id === null).map((node) => node.id))
  return flat
    .filter((node) => node.parent_id === null || roots.has(node.parent_id))
    .map((node) => node.id)
}

type AddTarget = { parentId: number | null } | null

/**
 * `/locations`：位置樹。桌面左邊是樹、右邊是選到的位置裡放了什麼；
 * 手機只有樹，點一列展開，搬移與排序都在「⋯」選單裡，不需要拖曳。
 */
export function LocationsPanel() {
  const t = useTranslations()
  const describe = useApiErrorMessage()
  const queryClient = useQueryClient()
  const readOnly = useReadOnly()
  const token = useAccessToken()
  const isMobile = useIsMobile()
  const scope = useFamilyScope()
  const sharing = useHouseholdSharing()
  const tree = useLocationTree()
  const create = useCreateLocation()
  const update = useUpdateLocation()
  const move = useMoveLocation()
  const reorder = useReorderLocations()
  const remove = useDeleteLocation()
  const bulkUpdate = useBulkUpdateItems()

  const flat = useMemo<TreeFlatNode[]>(() => flattenTree(tree.data ?? []), [tree.data])
  const byId = useMemo(() => new Map(flat.map((node) => [node.id, node])), [flat])

  const [expanded, setExpandedState] = useState<Set<number> | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [draft, setDraft] = useState("")
  const [adding, setAdding] = useState<AddTarget>(null)
  const [newName, setNewName] = useState("")
  const [addError, setAddError] = useState<string | null>(null)
  /** 新增最上層位置時的共用對象；undefined 表示還沒選，用預設（擁有者或管理員預設與家庭共用）。 */
  const [chosenHousehold, setNewHousehold] = useState<string | null | undefined>(undefined)
  const newHousehold = chosenHousehold === undefined ? sharing.defaultShare : chosenHousehold
  const [search, setSearch] = useState("")
  const [dragId, setDragId] = useState<number | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: number; position: DropPosition } | null>(null)
  const [deleteId, setDeleteId] = useState<number | null>(null)
  const [moveId, setMoveId] = useState<number | null>(null)
  const [movingItems, setMovingItems] = useState(false)
  const [announcement, setAnnouncement] = useState("")
  const [wide, setWide] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const focusRow = useRef<number | null>(null)

  const open = useMemo(() => expanded ?? new Set<number>(), [expanded])
  const setExpanded = useCallback(
    (change: (current: Set<number>) => void) => {
      setExpandedState((previous) => {
        const next = new Set(previous ?? [])
        change(next)
        try {
          localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next]))
        } catch {
          // 存不進去（隱私模式）就只在這次瀏覽記得。
        }
        return next
      })
    },
    [],
  )

  // 展開狀態記在這台裝置上，重新整理或下次再來時樹不會全部收起來。
  useEffect(() => {
    if (expanded !== null || !tree.data) return
    setExpandedState(new Set(readStoredExpanded() ?? defaultExpanded(flat)))
  }, [expanded, tree.data, flat])

  // 右欄只在桌面寬度出現；手機不載入它的物品清單。
  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      setWide(true)
      return
    }
    const media = window.matchMedia("(min-width: 1024px)")
    setWide(media.matches)
    const onChange = (event: MediaQueryListEvent) => setWide(event.matches)
    media.addEventListener?.("change", onChange)
    return () => media.removeEventListener?.("change", onChange)
  }, [])

  // 選到的位置放在網址（?at=），重新整理後右欄還在同一個位置。
  useEffect(() => {
    const at = Number(new URLSearchParams(window.location.search).get("at"))
    if (Number.isInteger(at) && at > 0) setSelectedId(at)
  }, [])
  const select = useCallback((id: number) => {
    setSelectedId(id)
    const url = new URL(window.location.href)
    if (url.searchParams.get("at") === String(id)) return
    url.searchParams.set("at", String(id))
    window.history.replaceState(window.history.state, "", url)
  }, [])

  useEffect(() => {
    if (focusRow.current === null) return
    const id = focusRow.current
    focusRow.current = null
    containerRef.current?.querySelector<HTMLElement>(`[data-testid="location-node-${id}"]`)?.focus()
  })

  const searching = search.trim().length > 0
  const visibleRows = useMemo(() => {
    const matches = searching ? searchNodes(flat, search) : flat
    const allowed = new Set(matches.map((node) => node.id))
    if (searching) {
      // 搜尋時連同祖先一起顯示，才看得出完整路徑。
      for (const match of matches) {
        let current = byId.get(match.id)
        let guard = 0
        while (current && current.parent_id !== null && guard < 128) {
          allowed.add(current.parent_id)
          current = byId.get(current.parent_id)
          guard += 1
        }
      }
    }
    const rows: Array<{ node: TreeFlatNode; depth: number; index: number; siblings: number }> = []
    const walk = (parentId: number | null, depth: number) => {
      const children = childrenOf(flat, parentId)
      children.forEach((node, index) => {
        if (!allowed.has(node.id)) return
        rows.push({ node, depth, index, siblings: children.length })
        if (searching || open.has(node.id)) walk(node.id, depth + 1)
      })
    }
    walk(null, 0)
    return rows
  }, [flat, byId, search, searching, open])

  const hasChildren = useCallback((id: number) => flat.some((node) => node.parent_id === id), [flat])

  const toggle = (id: number) => {
    setExpanded((current) => {
      if (current.has(id)) current.delete(id)
      else current.add(id)
    })
  }

  const failure = (error: unknown, fallback: string, name?: string) => {
    // 位置 API 把原因放在 `detail.code`（`duplicate_name`、`has_items`、`has_children`）
    const { code } = errorDetail(error)
    const shared = sharingError(t, error)
    if (shared) return shared
    if (code === "duplicate_name") return t("locations.errors.duplicateName", { name: name ?? "" })
    if (code === "has_items" || code === "has_children") return t("locations.errors.notEmpty")
    return describe(error, fallback)
  }

  const startRename = (node: TreeFlatNode) => {
    setEditingId(node.id)
    setDraft(node.name)
  }

  const commitRename = async () => {
    if (editingId === null) return
    const node = byId.get(editingId)
    const name = draft.trim()
    setEditingId(null)
    if (!node || !name || name === node.name) return
    try {
      await update.mutateAsync({ id: node.id, body: { name } })
      setAnnouncement(t("locations.tree.renamed", { name }))
    } catch (error) {
      toast.error(failure(error, t("locations.errors.renameFailed"), name))
    }
  }

  const startAdd = (parentId: number | null) => {
    setAdding({ parentId })
    setNewName("")
    setAddError(null)
    setNewHousehold(undefined)
    if (parentId !== null) setExpanded((current) => current.add(parentId))
  }

  const cancelAdd = () => {
    setAdding(null)
    setNewName("")
    setAddError(null)
  }

  /** 「廚房/冰箱/冷凍層」一次建立三層；路徑中已經有的位置直接沿用。 */
  const submitNew = async () => {
    const target = adding ?? (flat.length === 0 ? { parentId: null } : null)
    if (!target || create.isPending) return
    const submitted = newName
    const names = submitted
      .split(PATH_SEPARATOR)
      .map((part) => part.trim())
      .filter(Boolean)
    if (names.length === 0) return
    const known = [...flat]
    const opened: number[] = []
    let parentId = target.parentId
    let created = 0
    let last: number | null = null
    setAddError(null)
    try {
      for (const name of names) {
        const siblings = known.filter((node) => node.parent_id === parentId)
        // 家人共用、但自己不能改的同名位置不能沿用：另外建一個自己的
        const existing = siblings.find(
          (node) => node.name.toLowerCase() === name.toLowerCase() && node.can_edit !== false,
        )
        if (existing) {
          opened.push(existing.id)
          parentId = existing.id
          continue
        }
        const row = await create.mutateAsync({
          name,
          parent_id: parentId,
          // 共用範圍只設在最上層，底下各層跟著它
          // 一律明確送出：省略時伺服器會套用自己的預設，「只有自己」就存不成
          ...(parentId === null ? { household_id: newHousehold } : {}),
          sort_order: siblings.length ? Math.max(...siblings.map((node) => node.sort_order)) + 1 : 0,
        })
        known.push({
          id: row.id,
          parent_id: row.parent_id ?? null,
          name: row.name,
          kind: row.kind ?? null,
          sort_order: row.sort_order,
          path: row.path,
          item_count: 0,
          owner_id: row.owner_id ?? null,
          household_id: row.household_id ?? null,
          can_edit: row.can_edit,
        })
        if (parentId !== null) opened.push(parentId)
        parentId = row.id
        last = row.id
        created += 1
      }
    } catch (error) {
      setAddError(failure(error, t("locations.errors.createFailed"), names[created] ?? names[0]))
    }
    if (opened.length > 0) setExpanded((current) => opened.forEach((id) => current.add(id)))
    if (created === 0) {
      setAddError((current) => current ?? t("locations.errors.duplicateName", { name: names.at(-1) ?? "" }))
      return
    }
    if (last !== null) select(last)
    setAdding(target)
    setAnnouncement(t("locations.tree.created", { name: names.join(" › ") }))
    // 連續新增時，上一個還在儲存就開始打下一個名稱：只清掉送出去的那一個，不清掉剛打的字
    setNewName((current) => (current === submitted ? "" : current))
  }

  const performMove = async (nodeId: number, parentId: number | null, undoable = true) => {
    if (!canMove(flat, nodeId, parentId)) return false
    const node = byId.get(nodeId)
    if (!node) return false
    const from = node.parent_id
    const target = parentId === null ? t("locations.move.toRoot") : (byId.get(parentId)?.path ?? "")
    if (moveId !== null) focusRow.current = nodeId
    setMoveId(null)
    try {
      await move.mutateAsync({ id: nodeId, parentId })
    } catch (error) {
      toast.error(failure(error, t("locations.errors.moveFailed"), node.name))
      return false
    }
    if (parentId !== null) setExpanded((current) => current.add(parentId))
    const message =
      parentId === null
        ? t("locations.tree.movedToRoot", { name: node.name })
        : t("locations.tree.moved", { name: node.name, target })
    setAnnouncement(message)
    if (undoable) {
      showUndoToast(message, {
        undoLabel: t("state.undo"),
        onUndo: async () => {
          try {
            await move.mutateAsync({ id: nodeId, parentId: from })
          } catch (error) {
            toast.error(failure(error, t("locations.errors.moveFailed"), node.name))
          }
        },
      })
    }
    return true
  }

  /** 與家庭共用／收回共用：設在最上層，整棵樹一起變。 */
  const setHousehold = async (node: TreeFlatNode, householdId: string | null) => {
    try {
      await update.mutateAsync({ id: node.id, body: { household_id: householdId } })
    } catch (error) {
      toast.error(failure(error, t("taxonomy.sharing.errors.failed"), node.name))
      return
    }
    const message = t(householdId ? "taxonomy.sharing.sharedToast" : "taxonomy.sharing.unsharedToast", { name: node.name })
    setAnnouncement(message)
    toast.success(message)
  }

  const saveOrder = async (parentId: number | null, ids: number[], name: string) => {
    try {
      await reorder.mutateAsync({ parent_id: parentId, location_ids: ids })
      setAnnouncement(t("locations.tree.reordered", { name }))
    } catch (error) {
      toast.error(failure(error, t("locations.errors.reorderFailed"), name))
    }
  }

  const shift = (node: TreeFlatNode, delta: -1 | 1) => {
    const ids = childrenOf(flat, node.parent_id).map((sibling) => sibling.id)
    const index = ids.indexOf(node.id)
    const swap = index + delta
    if (index < 0 || swap < 0 || swap >= ids.length) return
    ;[ids[index], ids[swap]] = [ids[swap]!, ids[index]!]
    focusRow.current = node.id
    void saveOrder(node.parent_id, ids, node.name)
  }

  /** 拖到某一列的上緣或下緣：必要時先換到那一層，再排到它的前面或後面。 */
  const canDropAt = (sourceId: number, target: TreeFlatNode, position: DropPosition) => {
    if (sourceId === target.id) return false
    if (position === "inside") return canMove(flat, sourceId, target.id)
    const source = byId.get(sourceId)
    if (!source || isDescendant(flat, sourceId, target.id)) return false
    // 不同人建立的樹各自排序，不能互相穿插
    if ((source.owner_id ?? null) !== (target.owner_id ?? null)) return false
    return source.parent_id === target.parent_id || canMove(flat, sourceId, target.parent_id)
  }

  const dropAt = async (sourceId: number, target: TreeFlatNode, position: DropPosition) => {
    if (!canDropAt(sourceId, target, position)) return
    if (position === "inside") {
      await performMove(sourceId, target.id)
      return
    }
    const source = byId.get(sourceId)
    if (!source) return
    if (source.parent_id !== target.parent_id) {
      const moved = await performMove(sourceId, target.parent_id, false)
      if (!moved) return
    }
    const ids = childrenOf(flat, target.parent_id)
      .map((sibling) => sibling.id)
      .filter((id) => id !== sourceId)
    ids.splice(ids.indexOf(target.id) + (position === "after" ? 1 : 0), 0, sourceId)
    await saveOrder(target.parent_id, ids, source.name)
  }

  const deleteTarget = deleteId === null ? null : (byId.get(deleteId) ?? null)
  const moveTarget = moveId === null ? null : (byId.get(moveId) ?? null)

  const confirmDelete = async () => {
    if (!deleteTarget) return
    try {
      await remove.mutateAsync(deleteTarget.id)
      const message = t("locations.tree.deleted", { name: deleteTarget.name })
      setAnnouncement(message)
      toast.success(message)
      if (selectedId === deleteTarget.id) setSelectedId(deleteTarget.parent_id)
      focusRow.current = deleteTarget.parent_id
      setDeleteId(null)
    } catch (error) {
      toast.error(failure(error, t("locations.errors.deleteFailed"), deleteTarget.name))
      void tree.refetch()
    }
  }

  /** 刪除前把這個位置直接放的物品搬到別處；一次最多 100 件，搬到沒有為止。 */
  const moveItemsOfNode = async (targetId: number) => {
    if (!deleteTarget || !token) return
    setMovingItems(true)
    let moved = 0
    try {
      for (let round = 0; round < 50; round += 1) {
        const listed = await listItems(
          { locationId: deleteTarget.id, locationScope: "exact", perPage: 100 },
          token,
        )
        const ids = listed.items.map((item) => item.id)
        if (ids.length === 0) break
        await bulkUpdate.mutateAsync({ item_ids: ids, location_id: targetId, tag_mode: "replace" })
        moved += ids.length
      }
      toast.success(t("locations.delete.moved", { count: moved }))
    } catch (error) {
      toast.error(describe(error, t("locations.errors.moveItemsFailed")))
    } finally {
      setMovingItems(false)
      await queryClient.invalidateQueries({ queryKey: ["locations"] })
    }
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement || event.nativeEvent.isComposing) return
    if ((event.target as HTMLElement).closest("button, a")) return
    const index = visibleRows.findIndex((row) => row.node.id === selectedId)
    const current = index >= 0 ? visibleRows[index] : undefined
    const go = (id: number | undefined) => {
      if (id === undefined) return
      focusRow.current = id
      select(id)
    }
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      if (readOnly || !current || current.node.can_edit === false) return
      event.preventDefault()
      shift(current.node, event.key === "ArrowUp" ? -1 : 1)
      return
    }
    if (event.key === "ArrowDown") {
      event.preventDefault()
      go(visibleRows[Math.min(index + 1, visibleRows.length - 1)]?.node.id)
      return
    }
    if (event.key === "ArrowUp") {
      event.preventDefault()
      go(visibleRows[Math.max(index - 1, 0)]?.node.id)
      return
    }
    if (!current) return
    const { node } = current
    if (event.key === "ArrowRight") {
      event.preventDefault()
      if (hasChildren(node.id) && !open.has(node.id)) toggle(node.id)
      else go(childrenOf(flat, node.id)[0]?.id)
      return
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault()
      if (open.has(node.id) && hasChildren(node.id)) toggle(node.id)
      else if (node.parent_id !== null) go(node.parent_id)
      return
    }
    if (event.key === "Enter") {
      event.preventDefault()
      if (hasChildren(node.id)) toggle(node.id)
      return
    }
    if (readOnly || node.can_edit === false) return
    if (event.key === "F2") {
      event.preventDefault()
      startRename(node)
    } else if (event.key === "Delete") {
      event.preventDefault()
      setDeleteId(node.id)
    }
  }

  // 在家庭群組裡才需要說明：位置預設是自己的，最上層設為共用後家人才看得到（沒有自動合併）
  const scopeNote = scope.memberOf || scope.owned ? t("locations.scope.family") : undefined

  const addForm = (depth: number, parent: TreeFlatNode | null) => (
    <form method="post"
      className="space-y-1.5 py-1.5"
      style={{ paddingInlineStart: `min(40%, ${depth * 20 + 8}px)` }}
      onSubmit={(event) => {
        event.preventDefault()
        void submitNew()
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          autoFocus
          className="min-w-40 flex-1"
          value={newName}
          aria-label={
            parent
              ? t("locations.tree.addChildLabel", { name: parent.name })
              : t("locations.tree.addRootLabel")
          }
          aria-invalid={addError ? true : undefined}
          aria-describedby="location-add-help"
          placeholder={t("locations.tree.namePlaceholder")}
          onChange={(event) => {
            setNewName(event.target.value)
            setAddError(null)
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && flat.length > 0) cancelAdd()
          }}
        />
        <Button type="submit" size="sm" disabled={create.isPending || !newName.trim()}>
          {t("locations.tree.addSubmit")}
        </Button>
        {flat.length > 0 ? (
          <Button type="button" size="sm" variant="ghost" onClick={cancelAdd}>
            {t("locations.cancel")}
          </Button>
        ) : null}
      </div>
      {parent === null && !readOnly ? (
        <ShareScopeField
          id="location-add-share"
          groups={sharing.writable}
          value={newHousehold}
          onChange={setNewHousehold}
        />
      ) : null}
      <p id="location-add-help" className="text-xs text-muted-foreground">
        {addError ? (
          <span role="alert" className="text-destructive">
            {addError}
          </span>
        ) : (
          t("locations.tree.pathHint")
        )}
      </p>
    </form>
  )

  // 還沒有位置時只留標題：沒有標籤可印，說明也由下面的空白狀態負責。
  const heading =
    flat.length === 0 ? (
      <PageHeading title={t("nav.locations")} />
    ) : (
      <PageHeading title={t("nav.locations")} description={scopeNote}>
        <Button asChild variant="outline">
          <Link href="/locations/labels">{t("locations.tree.printLabels")}</Link>
        </Button>
        {readOnly ? null : (
          <Button asChild variant="outline">
            <Link href="/locations/from-photo">{t("locations.photo.title")}</Link>
          </Button>
        )}
        {readOnly ? null : (
          <Button type="button" onClick={() => startAdd(null)}>
            {t("locations.tree.add")}
          </Button>
        )}
      </PageHeading>
    )

  if (tree.isLoading || (tree.data && expanded === null)) {
    return (
      <>
        {heading}
        <BlockLoading rows={5} />
      </>
    )
  }

  if (tree.isError) {
    return (
      <>
        {heading}
        <BlockError
          message={t("locations.tree.loadFailed")}
          error={tree.error}
          onRetry={() => void tree.refetch()}
          retrying={tree.isFetching}
        />
      </>
    )
  }

  if (flat.length === 0) {
    return (
      <>
        {heading}
        <div className="max-w-measure space-y-3">
          <p className="text-sm text-muted-foreground">
            {readOnly
              ? t("locations.tree.emptyReadOnly")
              : scope.memberOf
                ? t("locations.tree.emptyMember")
                : t("locations.tree.empty")}
          </p>
          {readOnly ? null : addForm(0, null)}
          {readOnly ? null : (
            <Button asChild variant="outline">
              <Link href="/locations/from-photo">{t("locations.photo.title")}</Link>
            </Button>
          )}
        </div>
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </>
    )
  }

  const selected = selectedId === null ? null : (byId.get(selectedId) ?? null)

  return (
    <>
      {heading}
      {readOnly ? <p className="text-sm text-muted-foreground">{t("locations.tree.readOnly")}</p> : null}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
        <div className="min-w-0 space-y-3">
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("locations.tree.searchPlaceholder")}
            aria-label={t("locations.tree.searchPlaceholder")}
          />

          {searching && visibleRows.length === 0 ? (
            <div className="space-y-2 text-sm">
              <p className="text-muted-foreground">{t("locations.tree.noSearchResult")}</p>
              {readOnly ? null : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const name = search.trim()
                    setSearch("")
                    setAdding({ parentId: null })
                    setNewName(name)
                    setAddError(null)
                  }}
                >
                  {t("locations.tree.createFromSearch", { name: search.trim() })}
                </Button>
              )}
            </div>
          ) : (
            <div
              ref={containerRef}
              role="tree"
              aria-label={t("nav.locations")}
              className="border-y py-1"
              onKeyDown={onKeyDown}
              onDragOver={
                readOnly
                  ? undefined
                  : (event) => {
                      if (dragId !== null && canMove(flat, dragId, null)) event.preventDefault()
                    }
              }
              onDrop={
                readOnly
                  ? undefined
                  : (event) => {
                      if (dragId !== null && canMove(flat, dragId, null)) {
                        event.preventDefault()
                        void performMove(dragId, null)
                      }
                      setDragId(null)
                      setDropTarget(null)
                    }
              }
            >
              {visibleRows.map(({ node, depth, index, siblings }) => (
                <div key={node.id}>
                  <div style={{ paddingInlineStart: `min(40%, ${depth * 20}px)` }}>
                    <TreeNodeRow
                      node={node}
                      depth={depth}
                      hasChildren={hasChildren(node.id)}
                      expanded={searching || open.has(node.id)}
                      selected={selectedId === node.id}
                      dragging={dragId === node.id}
                      dropPosition={dropTarget?.id === node.id ? dropTarget.position : null}
                      dropInvalid={
                        dragId !== null &&
                        dragId !== node.id &&
                        !canDropAt(dragId, node, "inside") &&
                        !canDropAt(dragId, node, "before")
                      }
                      isMobile={isMobile}
                      readOnly={readOnly || node.can_edit === false}
                      sharedLabel={sharedLabel(t, sharing, node)}
                      shareActions={
                        readOnly ? [] : shareActions(t, sharing, node, (next) => void setHousehold(node, next))
                      }
                      editing={editingId === node.id}
                      draft={draft}
                      canMoveUp={!searching && index > 0}
                      canMoveDown={!searching && index < siblings - 1}
                      onToggle={() => toggle(node.id)}
                      onSelect={() => select(node.id)}
                      onStartEdit={() => startRename(node)}
                      onDraftChange={setDraft}
                      onCommitEdit={() => void commitRename()}
                      onCancelEdit={() => setEditingId(null)}
                      onAddChild={() => startAdd(node.id)}
                      onDelete={() => setDeleteId(node.id)}
                      onMoveRequest={() => setMoveId(node.id)}
                      onMoveUp={() => shift(node, -1)}
                      onMoveDown={() => shift(node, 1)}
                      onDragStart={() => {
                        setDragId(node.id)
                        select(node.id)
                      }}
                      onDragOver={(event, position) => {
                        if (dragId === null || !canDropAt(dragId, node, position)) {
                          setDropTarget(null)
                          return
                        }
                        event.preventDefault()
                        setDropTarget({ id: node.id, position })
                      }}
                      onDrop={(position) => {
                        if (dragId !== null) void dropAt(dragId, node, position)
                        setDragId(null)
                        setDropTarget(null)
                      }}
                      onDragEnd={() => {
                        setDragId(null)
                        setDropTarget(null)
                      }}
                    />
                  </div>
                  {!readOnly && node.can_edit !== false && adding?.parentId === node.id ? addForm(depth + 1, node) : null}
                </div>
              ))}
              {!readOnly && adding?.parentId === null ? addForm(0, null) : null}
            </div>
          )}
        </div>

        {wide ? (
          <aside className="hidden min-w-0 lg:block">
            <div className="sticky top-24">
              <LocationContents
                node={selected}
                childCount={selected ? flat.filter((node) => node.parent_id === selected.id).length : 0}
              />
            </div>
          </aside>
        ) : null}
      </div>

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      <LocationDeleteDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => {
          if (next) return
          // 取消或按 Esc：焦點回到那一列，鍵盤可以接著操作
          focusRow.current = deleteId
          setDeleteId(null)
        }}
        node={deleteTarget}
        itemCount={deleteTarget?.item_count ?? 0}
        childCount={deleteTarget ? flat.filter((node) => node.parent_id === deleteTarget.id).length : 0}
        onMoveItems={(targetId) => void moveItemsOfNode(targetId)}
        onShowChildren={() => {
          if (!deleteTarget) return
          const child = childrenOf(flat, deleteTarget.id)[0]
          setExpanded((current) => current.add(deleteTarget.id))
          if (child) {
            focusRow.current = child.id
            select(child.id)
          }
          setDeleteId(null)
        }}
        onDelete={() => void confirmDelete()}
        pending={remove.isPending}
        movingItems={movingItems}
      />

      <LocationMoveSheet
        open={moveTarget !== null}
        onOpenChange={(next) => {
          if (next) return
          focusRow.current = moveId
          setMoveId(null)
        }}
        node={moveTarget}
        flat={flat}
        side={isMobile ? "bottom" : "right"}
        onConfirm={(parentId) => {
          if (moveTarget) void performMove(moveTarget.id, parentId)
        }}
        pending={move.isPending}
      />
    </>
  )
}
