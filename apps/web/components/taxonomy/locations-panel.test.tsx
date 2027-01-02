import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

import { ApiError } from "@/lib/api/client"
import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { ReactNode } from "react"

import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"
import type { LocationTreeNode } from "@/lib/api/locations"

import { LocationsPanel } from "./locations-panel"

const hooks = vi.hoisted(() => ({
  tree: vi.fn(),
  reorder: vi.fn(),
  items: vi.fn(),
  groups: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
  bulk: vi.fn(),
}))

vi.mock("@/lib/hooks/use-locations", () => ({
  useLocationTree: () => hooks.tree(),
  useLocations: () => ({ data: [], isLoading: false }),
  useCreateLocation: () => hooks.create(),
  useUpdateLocation: () => hooks.update(),
  useMoveLocation: () => hooks.move(),
  useDeleteLocation: () => hooks.remove(),
  useReorderLocations: () => hooks.reorder(),
}))

vi.mock("@/lib/hooks/use-items", () => ({
  useBulkUpdateItems: () => hooks.bulk(),
  useItems: (filters: unknown) => hooks.items(filters),
}))

vi.mock("@/lib/hooks/use-groups", () => ({ useGroups: () => hooks.groups() }))

const listItemsMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api/groups", () => ({
  getGroup: async () => ({ members: [{ user_id: "u2", username: "olivia" }] }),
}))
vi.mock("@/lib/api/items", () => ({
  listItems: (...args: unknown[]) => listItemsMock(...args),
}))

vi.mock("@/lib/hooks/use-is-mobile", () => ({ useIsMobile: () => false }))

vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "jwt" }))

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

function node(
  id: number,
  name: string,
  parentId: number | null,
  children: LocationTreeNode[] = [],
  itemCount = 0,
  kind: string | null = null,
  path = name,
): LocationTreeNode {
  return {
    id,
    parent_id: parentId,
    name,
    kind,
    sort_order: 0,
    floor_plan_image_id: null,
    path,
    item_count: itemCount,
    children,
  } as LocationTreeNode
}

// 1F › Kitchen › (Fridge, Top shelf)、1F › Living room、2F
const treeData: LocationTreeNode[] = [
  node(1, "1F", null, [
    node(2, "Kitchen", 1, [
      node(5, "Fridge", 2, [], 0, null, "1F / Kitchen / Fridge"),
      node(4, "Top shelf", 2, [], 2, null, "1F / Kitchen / Top shelf"),
    ], 1, "room", "1F / Kitchen"),
    node(3, "Living room", 1, [], 0, null, "1F / Living room"),
  ], 0, "floor"),
  node(6, "2F", null, [], 0, "floor"),
]

const treeQuery = (data: LocationTreeNode[] | undefined, extra: Record<string, unknown> = {}) => ({
  data,
  isLoading: false,
  isError: false,
  isFetching: false,
  error: null,
  refetch: vi.fn(),
  ...extra,
})

let nextId = 100
function stubHooks() {
  nextId = 100
  hooks.tree.mockReturnValue(treeQuery(treeData))
  hooks.create.mockReturnValue({
    mutateAsync: vi.fn(async (body: { name: string; parent_id: number | null; sort_order: number }) => ({
      id: (nextId += 1),
      parent_id: body.parent_id,
      name: body.name,
      kind: null,
      sort_order: body.sort_order,
      path: body.name,
    })),
    isPending: false,
  })
  hooks.update.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false })
  hooks.move.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false })
  hooks.reorder.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue([]), isPending: false })
  hooks.remove.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue(undefined), isPending: false })
  hooks.bulk.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false })
  hooks.items.mockReturnValue({ data: { items: [], total: 0 }, isError: false, isFetching: false, refetch: vi.fn() })
  hooks.groups.mockReturnValue({ data: [] })
  listItemsMock.mockResolvedValue({ items: [], total: 0, page: 1, per_page: 20 })
}

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        {children}
      </NextIntlClientProvider>
    </QueryClientProvider>
  )
  return render(<LocationsPanel />, { wrapper })
}

function setViewport(wide: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("min-width") ? wide : false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  })
}

const row = (id: number) => screen.getByTestId(`location-node-${id}`)
const names = () =>
  screen.getAllByRole("treeitem").map((item) => `${item.getAttribute("aria-level")}:${item.textContent}`)
async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string, item: string) {
  await user.click(screen.getByRole("button", { name: `More actions for ${name}` }))
  await user.click(await screen.findByRole("menuitem", { name: item }))
}

// Radix 在 jsdom 需要 pointer capture／scrollIntoView polyfill
beforeAll(() => {
  Element.prototype.hasPointerCapture = vi.fn()
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
  Element.prototype.scrollIntoView = vi.fn()
})

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  window.history.replaceState(null, "", "/locations")
  useAuthStore.setState({ accessToken: "jwt", user: { id: "u1", username: "maya", is_read_only: false } as never })
  stubHooks()
  setViewport(false)
})

describe("LocationsPanel", () => {
  it("opens the top two levels on a first visit and shows direct item counts", () => {
    renderPanel()
    expect(screen.getByRole("tree", { name: "Locations" })).toBeInTheDocument()
    expect(names()).toEqual([
      "1:1FFloor",
      "2:KitchenRoom1 item",
      "3:Fridge",
      "3:Top shelf2 items",
      "2:Living room",
      "1:2FFloor",
    ])
  })

  it("remembers what was collapsed across visits", async () => {
    const user = userEvent.setup()
    const first = renderPanel()
    await user.click(screen.getByRole("button", { name: "Collapse Kitchen" }))
    expect(screen.queryByTestId("location-node-5")).not.toBeInTheDocument()
    first.unmount()

    renderPanel()
    expect(row(2)).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByTestId("location-node-5")).not.toBeInTheDocument()
    expect(row(3)).toBeInTheDocument()
  })

  it("has one add button and builds several levels from one entry", async () => {
    const user = userEvent.setup()
    renderPanel()
    expect(screen.getAllByRole("button", { name: "Add location" })).toHaveLength(1)
    expect(screen.queryByRole("textbox", { name: "Name of the new location" })).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Add location" }))
    const field = screen.getByRole("textbox", { name: "Name of the new location" })
    expect(field).toHaveFocus()
    await user.type(field, "Garage / Shelf/Box{Enter}")

    const create = hooks.create.mock.results[0]!.value.mutateAsync
    await waitFor(() => expect(create).toHaveBeenCalledTimes(3))
    expect(create.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      { name: "Garage", parent_id: null, household_id: null, sort_order: 1 },
      { name: "Shelf", parent_id: 101, sort_order: 0 },
      { name: "Box", parent_id: 102, sort_order: 0 },
    ])
    await waitFor(() => expect(field).toHaveValue(""))
    expect(field).toBeInTheDocument()
  })

  it("reuses locations that already exist in a typed path", async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole("button", { name: "Add location" }))
    await user.type(screen.getByRole("textbox", { name: "Name of the new location" }), "1f/kitchen/Drawer{Enter}")
    const create = hooks.create.mock.results[0]!.value.mutateAsync
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(create).toHaveBeenCalledWith({ name: "Drawer", parent_id: 2, sort_order: 1 })
  })

  it("explains a duplicate name next to the field without calling the server", async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole("button", { name: "Add location" }))
    const field = screen.getByRole("textbox", { name: "Name of the new location" })
    await user.type(field, "2F{Enter}")
    expect(await screen.findByRole("alert")).toHaveTextContent("2F")
    expect(field).toHaveValue("2F")
    expect(hooks.create.mock.results[0]!.value.mutateAsync).not.toHaveBeenCalled()
  })

  it("keeps the typed name and shows the reason when the server refuses", async () => {
    const mutateAsync = vi.fn().mockRejectedValue(new ApiError(409, { detail: { code: "duplicate_name" } }))
    hooks.create.mockReturnValue({ mutateAsync, isPending: false })
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole("button", { name: "Add location" }))
    const field = screen.getByRole("textbox", { name: "Name of the new location" })
    await user.type(field, "Attic{Enter}")
    expect(await screen.findByRole("alert")).toHaveTextContent("Attic")
    expect(field).toHaveValue("Attic")
  })

  it("adds a location inside another from the row menu", async () => {
    const user = userEvent.setup()
    renderPanel()
    await openMenu(user, "Fridge", "Add a location inside")
    const field = await screen.findByRole("textbox", { name: "Name of the new location inside “Fridge”" })
    await user.type(field, "Freezer{Enter}")
    const create = hooks.create.mock.results[0]!.value.mutateAsync
    await waitFor(() => expect(create).toHaveBeenCalledWith({ name: "Freezer", parent_id: 5, sort_order: 0 }))
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("textbox", { name: /Name of the new location/ })).not.toBeInTheDocument()
  })

  it("keeps the next name typed while the previous one is still being saved", async () => {
    const user = userEvent.setup()
    let finish: (row: unknown) => void = () => undefined
    const mutateAsync = vi.fn(
      (body: { name: string; parent_id: number | null; sort_order: number }) =>
        new Promise((resolve) => {
          finish = () => resolve({ id: 201, parent_id: body.parent_id, name: body.name, kind: null, sort_order: body.sort_order, path: body.name })
        }),
    )
    hooks.create.mockReturnValue({ mutateAsync, isPending: false })
    renderPanel()
    await openMenu(user, "Fridge", "Add a location inside")
    const field = await screen.findByRole("textbox", { name: "Name of the new location inside “Fridge”" })
    await user.type(field, "Freezer{Enter}")
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    // 伺服器還沒回應就接著打下一個
    await user.clear(field)
    await user.type(field, "Chiller")
    await act(async () => {
      finish(undefined)
    })
    expect(await screen.findByText("Created Freezer.")).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Name of the new location inside “Fridge”" })).toHaveValue("Chiller")
  })

  it("renames with F2 and commits on Enter", async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(row(3))
    await user.keyboard("{F2}")
    const field = screen.getByRole("textbox", { name: "New name for “Living room”" })
    await user.clear(field)
    await user.type(field, "Lounge{Enter}")
    const update = hooks.update.mock.results[0]!.value.mutateAsync
    await waitFor(() => expect(update).toHaveBeenCalledWith({ id: 3, body: { name: "Lounge" } }))
  })

  it("reorders siblings from the menu on every width", async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole("button", { name: "More actions for Kitchen" }))
    expect(await screen.findByRole("menuitem", { name: "Move up" })).toHaveAttribute("aria-disabled", "true")
    await user.click(screen.getByRole("menuitem", { name: "Move down" }))
    const reorder = hooks.reorder.mock.results[0]!.value.mutateAsync
    await waitFor(() => expect(reorder).toHaveBeenCalledWith({ parent_id: 1, location_ids: [3, 2] }))
  })

  it("reorders with Alt+Arrow and walks the tree with the arrow keys", async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(row(3))
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}")
    const reorder = hooks.reorder.mock.results[0]!.value.mutateAsync
    await waitFor(() => expect(reorder).toHaveBeenCalledWith({ parent_id: 1, location_ids: [3, 2] }))

    await user.keyboard("{ArrowDown}")
    await waitFor(() => expect(row(6)).toHaveFocus())
    await user.keyboard("{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}")
    await waitFor(() => expect(row(2)).toHaveFocus())
    await user.keyboard("{ArrowLeft}")
    expect(row(2)).toHaveAttribute("aria-expanded", "false")
    await user.keyboard("{Enter}")
    expect(row(2)).toHaveAttribute("aria-expanded", "true")
  })

  it("moves a location from the menu without dragging and offers undo", async () => {
    const user = userEvent.setup()
    renderPanel()
    await openMenu(user, "Living room", "Move to…")
    const sheet = await screen.findByRole("dialog")
    expect(within(sheet).getByRole("heading", { name: "Where should “Living room” go?" })).toBeInTheDocument()
    expect(within(sheet).getByRole("button", { name: "Close" })).toBeInTheDocument()
    await user.click(within(sheet).getByRole("button", { name: "2F" }))

    const move = hooks.move.mock.results[0]!.value.mutateAsync
    await waitFor(() => expect(move).toHaveBeenCalledWith({ id: 3, parentId: 6 }))
    await waitFor(() => expect(toast).toHaveBeenCalled())
    const [message, options] = toast.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }]
    expect(message).toBe("Moved Living room to 2F.")
    expect(options.action.label).toBe("Undo")
    await act(async () => options.action.onClick())
    expect(move).toHaveBeenLastCalledWith({ id: 3, parentId: 1 })
  })

  it("drops into a location, refuses its own descendants, and drops on the tree for the top level", async () => {
    renderPanel()
    const move = hooks.move.mock.results[0]!.value.mutateAsync

    fireEvent.dragStart(row(1))
    fireEvent.dragOver(row(5))
    expect(row(5)).toHaveAttribute("data-drop-invalid", "true")
    fireEvent.drop(row(5))
    fireEvent.dragEnd(row(1))
    expect(move).not.toHaveBeenCalled()

    fireEvent.dragStart(row(3))
    fireEvent.dragOver(row(6))
    expect(row(6)).toHaveAttribute("data-drop-position", "inside")
    fireEvent.drop(row(6))
    await waitFor(() => expect(move).toHaveBeenCalledWith({ id: 3, parentId: 6 }))

    fireEvent.dragStart(row(5))
    fireEvent.drop(screen.getByRole("tree"))
    await waitFor(() => expect(move).toHaveBeenCalledWith({ id: 5, parentId: null }))
  })

  it("drops on the edge of a row to change the order", async () => {
    renderPanel()
    const target = row(2)
    target.getBoundingClientRect = () => ({ top: 100, height: 44, left: 0, width: 300, bottom: 144, right: 300, x: 0, y: 100, toJSON: () => ({}) })
    fireEvent.dragStart(row(3))
    const at = (event: Event) => {
      Object.defineProperty(event, "clientY", { value: 103 })
      return event
    }
    fireEvent(target, at(createEvent.dragOver(target)))
    expect(target).toHaveAttribute("data-drop-position", "before")
    fireEvent(target, at(createEvent.drop(target)))
    const reorder = hooks.reorder.mock.results[0]!.value.mutateAsync
    await waitFor(() => expect(reorder).toHaveBeenCalledWith({ parent_id: 1, location_ids: [3, 2] }))
    expect(hooks.move.mock.results[0]!.value.mutateAsync).not.toHaveBeenCalled()
  })

  it("explains why a location with items or locations inside cannot be deleted yet", async () => {
    const user = userEvent.setup()
    renderPanel()
    await openMenu(user, "Kitchen", "Delete")
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByRole("heading", { name: "“Kitchen” cannot be deleted yet" })).toBeInTheDocument()
    expect(dialog).toHaveTextContent("1 item is stored here")
    expect(dialog).toHaveTextContent("It still contains 2 locations")
    expect(within(dialog).queryByRole("button", { name: "Delete location" })).not.toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: "Move 1 item" })).toBeDisabled()
    await user.click(within(dialog).getByRole("button", { name: "Show the locations inside" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument())
    expect(row(5)).toHaveAttribute("aria-selected", "true")
  })

  it("confirms deleting an empty location by name with a destructive action", async () => {
    const user = userEvent.setup()
    renderPanel()
    await openMenu(user, "Living room", "Delete")
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByRole("heading", { name: "Delete location “Living room”?" })).toBeInTheDocument()
    const confirm = within(dialog).getByRole("button", { name: "Delete location" })
    expect(confirm.className).toContain("bg-destructive")
    await user.click(confirm)
    await waitFor(() => expect(hooks.remove.mock.results[0]!.value.mutateAsync).toHaveBeenCalledWith(3))
    expect(toast.success).toHaveBeenCalledWith("Deleted Living room.")
  })

  it("links each row to its items, floor plan and label", async () => {
    const user = userEvent.setup()
    renderPanel()
    expect(screen.getByRole("link", { name: "Print location labels" })).toHaveAttribute("href", "/locations/labels")
    await user.click(screen.getByRole("button", { name: "More actions for Fridge" }))
    expect(await screen.findByRole("menuitem", { name: "View items" })).toHaveAttribute("href", "/items?location=5")
    expect(screen.getByRole("menuitem", { name: "Floor plan" })).toHaveAttribute("href", "/locations/5/plan")
    expect(screen.getByRole("menuitem", { name: "Print label" })).toHaveAttribute("href", "/locations/labels?ids=5")
  })

  it("filters by search, keeps ancestors visible, and offers to add a missing name", async () => {
    const user = userEvent.setup()
    renderPanel()
    const search = screen.getByRole("searchbox", { name: "Search locations" })
    await user.type(search, "shelf")
    expect(names()).toEqual(["1:1FFloor", "2:KitchenRoom1 item", "3:Top shelf2 items"])
    await user.clear(search)
    await user.type(search, "Attic")
    await user.click(screen.getByRole("button", { name: "Add “Attic”" }))
    expect(screen.getByRole("textbox", { name: "Name of the new location" })).toHaveValue("Attic")
  })

  it("shows the selected location's contents beside the tree on a wide screen and keeps it in the URL", async () => {
    setViewport(true)
    hooks.items.mockReturnValue({
      data: { items: [{ id: "i1", name: "Olive oil", quantity: 2 }], total: 3 },
      isError: false,
      isFetching: false,
      refetch: vi.fn(),
    })
    const user = userEvent.setup()
    renderPanel()
    expect(screen.getByText("Select a location to see what is in it.")).toBeInTheDocument()
    await user.click(row(4))
    expect(screen.getByRole("heading", { name: "Top shelf" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Olive oil/ })).toHaveAttribute("href", "/items/i1")
    expect(screen.getByText("2 more")).toBeInTheDocument()
    expect(hooks.items).toHaveBeenLastCalledWith(expect.objectContaining({ locationId: 4, locationScope: "exact" }))
    expect(window.location.search).toBe("?at=4")
  })

  it("does not load the contents pane on a phone", () => {
    renderPanel()
    expect(hooks.items).not.toHaveBeenCalled()
  })

  it("shows loading, then an error with retry", async () => {
    hooks.tree.mockReturnValue(treeQuery(undefined, { isLoading: true }))
    const view = renderPanel()
    expect(screen.getByRole("status")).toBeInTheDocument()
    view.unmount()

    const refetch = vi.fn()
    hooks.tree.mockReturnValue(treeQuery(undefined, { isError: true, error: new Error("offline"), refetch }))
    renderPanel()
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load locations.")
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }))
    expect(refetch).toHaveBeenCalled()
  })

  it("starts an empty account with the add field already open", async () => {
    hooks.tree.mockReturnValue(treeQuery([]))
    const user = userEvent.setup()
    renderPanel()
    expect(screen.getByText(/No locations yet. Add the first one/)).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Print location labels" })).not.toBeInTheDocument()
    await user.type(screen.getByRole("textbox", { name: "Name of the new location" }), "Kitchen{Enter}")
    await waitFor(() =>
      expect(hooks.create.mock.results[0]!.value.mutateAsync).toHaveBeenCalledWith({
        name: "Kitchen",
        parent_id: null,
        household_id: null,
        sort_order: 0,
      }),
    )
  })

  const family = { id: "g1", name: "Chen home", is_owner: false, my_role: "editor", owner_username: "olivia", member_count: 3 }

  it("tells a family member why the list is empty: nothing has been shared yet", () => {
    hooks.tree.mockReturnValue(treeQuery([]))
    hooks.groups.mockReturnValue({ data: [family] })
    renderPanel()
    expect(screen.getByText(/Your family has not shared any locations yet/)).toBeInTheDocument()
  })

  it("explains sharing when the account is in a family group", () => {
    hooks.groups.mockReturnValue({ data: [family] })
    renderPanel()
    expect(screen.getByText(/Share a top-level location with your family.*shared by default when the family.s owner or an admin adds them/)).toBeInTheDocument()
    expect(screen.getByText(/not merged automatically/)).toBeInTheDocument()
  })

  it("shares a top-level location with the family and takes it back; lower levels have no such control", async () => {
    hooks.groups.mockReturnValue({ data: [family] })
    hooks.tree.mockReturnValue(
      treeQuery([
        ...treeData.slice(0, 1).map((root) => ({ ...root, owner_id: "u1" })),
        { ...node(6, "2F", null, [], 0, "floor"), owner_id: "u1", household_id: "g1" },
      ]),
    )
    const user = userEvent.setup()
    renderPanel()
    expect(within(row(6)).getByTestId("shared-mark")).toHaveTextContent("Shared with family")
    await user.click(screen.getByRole("button", { name: "More actions for 1F" }))
    await user.click(await screen.findByRole("menuitem", { name: "Share with family" }))
    const update = hooks.update.mock.results[0]!.value.mutateAsync
    await waitFor(() => expect(update).toHaveBeenCalledWith({ id: 1, body: { household_id: "g1" } }))
    expect(toast.success).toHaveBeenCalledWith("“1F” and everything under it is now visible to your family")
    await user.click(screen.getByRole("button", { name: "More actions for 2F" }))
    await user.click(await screen.findByRole("menuitem", { name: "Stop sharing" }))
    await waitFor(() => expect(update).toHaveBeenCalledWith({ id: 6, body: { household_id: null } }))
    await user.click(screen.getByRole("button", { name: "More actions for Kitchen" }))
    expect(await screen.findByRole("menuitem", { name: "Rename" })).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Share with family" })).not.toBeInTheDocument()
  })

  it("shows who shared a tree and keeps it read-only when the server says so", async () => {
    hooks.groups.mockReturnValue({ data: [{ ...family, my_role: "viewer" }] })
    hooks.tree.mockReturnValue(
      treeQuery([
        { ...node(20, "Garage", null), owner_id: "u2", household_id: "g1", can_edit: false },
        ...treeData.map((root) => ({ ...root, owner_id: "u1" })),
      ]),
    )
    const user = userEvent.setup()
    renderPanel()
    expect(await within(row(20)).findByText("Shared by olivia")).toBeInTheDocument()
    expect(row(20)).not.toHaveAttribute("draggable", "true")
    await user.click(screen.getByRole("button", { name: "More actions for Garage" }))
    expect(await screen.findByRole("menuitem", { name: "View items" })).toBeInTheDocument()
    for (const name of ["Rename", "Delete", "Move to…", "Add a location inside", "Share with family", "Stop sharing"]) {
      expect(screen.queryByRole("menuitem", { name })).not.toBeInTheDocument()
    }
  })

  it("shares a new top-level location by default for the family's admin, and sends an explicit null when unticked", async () => {
    hooks.groups.mockReturnValue({ data: [{ ...family, my_role: "admin" }] })
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole("button", { name: "Add location" }))
    expect(screen.getByRole("checkbox", { name: "Share with family" })).toBeChecked()
    await user.click(screen.getByRole("checkbox", { name: "Share with family" }))
    await user.type(screen.getByRole("textbox", { name: "Name of the new location" }), "Garage")
    await user.click(screen.getByRole("button", { name: "Add" }))
    await waitFor(() =>
      expect(hooks.create.mock.results[0]!.value.mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Garage", parent_id: null, household_id: null }),
      ),
    )
  })

  it("offers sharing when adding a top-level location", async () => {
    hooks.groups.mockReturnValue({ data: [family] })
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole("button", { name: "Add location" }))
    await user.type(screen.getByRole("textbox", { name: "Name of the new location" }), "Garage")
    // 能編輯的家人預設就是共用，不必勾
    expect(screen.getByRole("checkbox", { name: "Share with family" })).toBeChecked()
    await user.click(screen.getByRole("button", { name: "Add" }))
    await waitFor(() =>
      expect(hooks.create.mock.results[0]!.value.mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Garage", parent_id: null, household_id: "g1" }),
      ),
    )
  })

  it("is honestly read-only for a read-only account", async () => {
    useAuthStore.setState({ accessToken: "jwt", user: { id: "u1", username: "maya", is_read_only: true } as never })
    const user = userEvent.setup()
    renderPanel()
    expect(screen.getByText("Your account is read-only, so you can only view locations.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Add location" })).not.toBeInTheDocument()
    expect(row(3)).not.toHaveAttribute("draggable", "true")
    await user.click(screen.getByRole("button", { name: "More actions for Living room" }))
    expect(await screen.findByRole("menuitem", { name: "View items" })).toBeInTheDocument()
    for (const name of ["Rename", "Delete", "Move to…", "Add a location inside", "Move up"]) {
      expect(screen.queryByRole("menuitem", { name })).not.toBeInTheDocument()
    }
    await user.keyboard("{Escape}")
    await user.click(row(3))
    await user.keyboard("{F2}")
    expect(screen.queryByRole("textbox", { name: /New name/ })).not.toBeInTheDocument()
  })
})
