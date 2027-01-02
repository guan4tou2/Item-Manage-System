import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import type { ItemRead } from "@/lib/api/items"
import * as inventoryApi from "@/lib/api/inventory"
import * as itemsApi from "@/lib/api/items"
import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"
import { toast } from "sonner"

import { ItemsListClient } from "./items-list-client"
import { itemFixture } from "@/lib/api/fixtures"

const replace = vi.fn()
const searchParamsRef = { current: new URLSearchParams() }

vi.mock("next/navigation", () => ({
  usePathname: () => "/items",
  useRouter: () => ({ replace }),
  useSearchParams: () => searchParamsRef.current,
}))

vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => "jwt",
}))

vi.mock("@/lib/hooks/use-categories", () => ({
  useCategories: () => ({ data: [] }),
}))

vi.mock("@/lib/hooks/use-locations", () => ({
  useLocations: () => ({
    data: [
      {
        id: 7,
        parent_id: null,
        name: "1F",
        kind: "floor",
        sort_order: 0,
        floor_plan_image_id: null,
        path: "1F",
      },
      {
        id: 8,
        parent_id: null,
        name: "2F",
        kind: "floor",
        sort_order: 1,
        floor_plan_image_id: null,
        path: "2F",
      },
    ],
  }),
}))

vi.mock("@/lib/hooks/use-tags", () => ({
  useTags: () => ({ data: [{ id: 1, name: "network" }] }),
}))

const aiStatus = vi.hoisted(() => ({ enabled: true as boolean | undefined }))
vi.mock("@/components/ai/use-ai-status", () => ({
  useAiStatus: () => ({ enabled: aiStatus.enabled, isPending: false }),
}))

// 位置選擇器（WS-5）在桌面是 Radix 下拉；這裡換成原生 select，只驗證批次列怎麼用它
vi.mock("@/components/locations/location-select", () => ({
  LocationSelect: (props: { label?: string; value: number | null; onChange: (id: number | null) => void; nodes?: Array<{ id: number; path: string }> }) => (
    <select
      aria-label={props.label}
      value={props.value ?? ""}
      onChange={(event) => props.onChange(event.target.value ? Number(event.target.value) : null)}
    >
      <option value="" />
      {(props.nodes ?? []).map((node) => <option key={node.id} value={node.id}>{node.path}</option>)}
    </select>
  ),
}))

const undoToast = vi.hoisted(() => ({ show: vi.fn() }))
vi.mock("@/components/common/undo-toast", () => ({
  showUndoToast: undoToast.show,
}))

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

function item(id: string, name: string): ItemRead {
  return itemFixture({ id, name })
}

function renderClient() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })

  const view = render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <ItemsListClient />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
  return { ...view, queryClient }
}

describe("ItemsListClient bulk actions", () => {
  beforeEach(() => {
    replace.mockReset()
    useAuthStore.setState({ user: { id: "owner-1", is_read_only: false } as never })
    searchParamsRef.current = new URLSearchParams()
    vi.restoreAllMocks()
    vi.spyOn(itemsApi, "listItems").mockResolvedValue({
      items: [item("item-1", "Router"), item("item-2", "Switch")],
      total: 2,
      page: 1,
      per_page: 20,
    })
    vi.spyOn(itemsApi, "bulkUpdateItems").mockResolvedValue({ updated: 2, deleted: 0 })
    vi.spyOn(itemsApi, "bulkDeleteItems").mockResolvedValue({ updated: 0, deleted: 2 })
    vi.spyOn(itemsApi, "restoreItem").mockResolvedValue(undefined)
    vi.spyOn(inventoryApi, "adjustInventory").mockResolvedValue({ id: "move-1", quantity: 0 } as never)
    vi.spyOn(inventoryApi, "undoAdjustment").mockResolvedValue({ id: "move-2", quantity: 1 } as never)
    undoToast.show.mockReset()
    aiStatus.enabled = true
  })

  afterEach(() => useAuthStore.setState({ user: null }))

  it("moves the selection to Trash without a confirm dialog and offers undo", async () => {
    renderClient()

    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all items" }))
    fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }))

    await waitFor(() => {
      expect(itemsApi.bulkDeleteItems).toHaveBeenCalledWith(
        { item_ids: ["item-1", "item-2"] },
        "jwt",
      )
    })
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    await waitFor(() => expect(undoToast.show).toHaveBeenCalledWith("Moved 2 items to Trash", expect.anything()))

    await act(async () => { await undoToast.show.mock.calls[0]![1].onUndo() })

    expect(itemsApi.restoreItem).toHaveBeenCalledWith("item-1", "jwt")
    expect(itemsApi.restoreItem).toHaveBeenCalledWith("item-2", "jwt")
  })

  it("adds tags to the selection by default and can replace them", async () => {
    renderClient()

    fireEvent.click(await screen.findByRole("checkbox", { name: "Select Router" }))
    fireEvent.click(screen.getByRole("button", { name: "Tags" }))
    const dialog = await screen.findByRole("dialog", { name: "Tag 1 item" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply tags" }))
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Enter at least one tag.")
    expect(itemsApi.bulkUpdateItems).not.toHaveBeenCalled()

    fireEvent.change(within(dialog).getByLabelText("Tags"), {
      target: { value: "packed, ready" },
    })
    fireEvent.click(within(dialog).getByRole("radio", { name: "Replace existing tags" }))
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply tags" }))

    await waitFor(() => {
      expect(itemsApi.bulkUpdateItems).toHaveBeenCalledWith(
        {
          item_ids: ["item-1"],
          tag_names: ["packed", "ready"],
          tag_mode: "replace",
        },
        "jwt",
      )
    })
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    // RO-19：選取留著，加完標籤可以接著移動位置
    expect(screen.getByRole("checkbox", { name: "Select Router" })).toBeChecked()
  })

  // RO-05：新增到一半離開或登入逾時留下的內容，在清單上提醒並一步回去
  it("reminds about an unsaved new item and can discard it", async () => {
    localStorage.setItem("ims-item-draft:new:owner-1", JSON.stringify({ savedAt: Date.now(), values: { name: "Half typed milk" } }))
    renderClient()

    const notice = await screen.findByTestId("new-item-draft-notice")
    expect(notice).toHaveTextContent("You have an unsaved new item: Half typed milk")
    expect(within(notice).getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/items/new")

    fireEvent.click(within(notice).getByRole("button", { name: "Discard" }))

    expect(screen.queryByTestId("new-item-draft-notice")).not.toBeInTheDocument()
    expect(localStorage.getItem("ims-item-draft:new:owner-1")).toBeNull()
  })

  it("bulk moves selected items to a location", async () => {
    renderClient()

    fireEvent.click(await screen.findByRole("checkbox", { name: "Select Router" }))
    fireEvent.click(screen.getByRole("button", { name: "Move" }))
    const dialog = await screen.findByRole("dialog", { name: "Move 1 item" })
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Move selected to" }), { target: { value: "7" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Move items" }))

    await waitFor(() => {
      expect(itemsApi.bulkUpdateItems).toHaveBeenCalledWith(
        {
          item_ids: ["item-1"],
          location_id: 7,
          tag_mode: "replace",
        },
        "jwt",
      )
    })
  })

  it("links selected items to the bulk label print page", async () => {
    renderClient()

    fireEvent.click(await screen.findByRole("checkbox", { name: "Select Router" }))

    expect(screen.getByRole("link", { name: "Print labels" })).toHaveAttribute(
      "href",
      "/items/labels?ids=item-1",
    )
  })

  // RO-17：低庫存篩選與數量排序寫進網址，重新整理或分享連結都還在
  it("toggles the low-stock filter in the URL", async () => {
    renderClient()

    fireEvent.click(await screen.findByTestId("low-stock-filter"))

    expect(replace).toHaveBeenCalledWith("/items?low_stock=true", { scroll: false })
  })

  it("searches tags and notes too, and says so in the search box", async () => {
    renderClient()

    expect(await screen.findByPlaceholderText("Search by name, barcode, tag or notes…")).toBeInTheDocument()
  })

  it("lets a link opened right after typing win over writing the search to the URL", async () => {
    const keep = vi.spyOn(window.history, "replaceState")
    renderClient()
    const link = await screen.findByRole("link", { name: "Router" })
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Rou" } })
    fireEvent.click(link)
    expect(keep).toHaveBeenCalledWith(null, "", "/items?q=Rou")
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)) })
    expect(replace).not.toHaveBeenCalled()
  })

  it("writes the expiry filter and sort when a chip is chosen", async () => {
    renderClient()

    fireEvent.click(await screen.findByRole("button", { name: "Within 7 days" }))

    expect(replace).toHaveBeenCalledWith("/items?expiry=expiring_soon&sort=expiry_asc", {
      scroll: false,
    })
  })

  it.each(["favorite=false", "loan=overdue", "min_quantity=0", "max_quantity=0"])(
    "can clear %s when a filtered list has no matches",
    async (query) => {
      searchParamsRef.current = new URLSearchParams(query)
      vi.mocked(itemsApi.listItems).mockResolvedValue({ items: [], total: 0, page: 1, per_page: 20 })
      renderClient()

      expect(await screen.findByText("No items match your search or filters.")).toBeInTheDocument()
      expect(screen.queryByRole("link", { name: "Add your first item" })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: "Clear search and filters" }))
      expect(replace).toHaveBeenCalledWith("/items", { scroll: false })
    },
  )

  it("retries a failed search and keeps its filters", async () => {
    searchParamsRef.current = new URLSearchParams("q=router&location=7")
    vi.mocked(itemsApi.listItems).mockRejectedValueOnce(new Error("Unavailable"))
    renderClient()

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load items.")
    expect(screen.queryByText("No items match your filters")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))

    expect(await screen.findByRole("checkbox", { name: "Select Router" })).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(itemsApi.listItems).toHaveBeenCalledTimes(2)
    expect(itemsApi.listItems).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: "router", locationId: 7 }),
      "jwt",
    )
    expect(replace).not.toHaveBeenCalled()
  })

  it("clears an unmatched search and its filters from the empty result", async () => {
    searchParamsRef.current = new URLSearchParams("q=unknown&location=7")
    vi.mocked(itemsApi.listItems).mockResolvedValue({ items: [], total: 0, page: 1, per_page: 20 })
    renderClient()

    fireEvent.click(await screen.findByRole("button", { name: "Clear search and filters" }))
    expect(replace).toHaveBeenCalledWith("/items", { scroll: false })
  })

  it("keeps visible items when a background refresh fails", async () => {
    const { queryClient } = renderClient()
    expect(await screen.findByRole("checkbox", { name: "Select Router" })).toBeInTheDocument()

    vi.mocked(itemsApi.listItems).mockRejectedValueOnce(new Error("Unavailable"))
    await act(() => queryClient.invalidateQueries({ queryKey: ["items"] }))

    expect(await screen.findByRole("alert")).toHaveTextContent("Showing the last loaded results.")
    expect(screen.getByRole("checkbox", { name: "Select Router" })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument())
  })

  it("recovers an unavailable results page without losing the search or filters", async () => {
    searchParamsRef.current = new URLSearchParams("q=router&location=7&page=4")
    vi.mocked(itemsApi.listItems).mockResolvedValue({ items: [], total: 22, page: 4, per_page: 20 })
    renderClient()

    expect(await screen.findByText("This page is no longer available.")).toBeInTheDocument()
    expect(screen.queryByText("No items match your filters")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Go to page 2" }))
    expect(replace).toHaveBeenCalledWith("/items?q=router&location=7&page=2", { scroll: false })
  })

  it("takes one from the list in one tap, announces it and can undo", async () => {
    searchParamsRef.current = new URLSearchParams("expiry=expired&sort=expiry_asc")
    vi.spyOn(itemsApi, "listItems").mockResolvedValue({
      items: [
        {
          ...item("item-1", "Milk"),
          quantity: 1,
          track_batches: true,
          soonest_expiry: "2026-10-01",
        },
      ],
      total: 1,
      page: 1,
      per_page: 20,
    })

    renderClient()

    fireEvent.click(await screen.findByRole("button", { name: "Use 1: Milk" }))

    await waitFor(() =>
      expect(inventoryApi.adjustInventory).toHaveBeenCalledWith(
        "item-1",
        expect.objectContaining({ reason: "use", request_id: expect.any(String) }),
        "jwt",
      ),
    )
    await waitFor(() => expect(undoToast.show).toHaveBeenCalledWith("Used 1: Milk. 0 left", expect.anything()))
    expect(screen.getByTestId("items-list-announce")).toHaveTextContent("Used 1: Milk. 0 left")

    await act(async () => { await undoToast.show.mock.calls[0]![1].onUndo() })

    expect(inventoryApi.undoAdjustment).toHaveBeenCalledWith("item-1", "move-1", "jwt")
    expect(screen.getByTestId("items-list-announce")).toHaveTextContent("Undone: Milk. Now 1")
  })

  it("restores the quantity and says why when taking one fails", async () => {
    vi.mocked(inventoryApi.adjustInventory).mockRejectedValue(new ApiError(409, { detail: "insufficient_quantity" }))
    renderClient()

    fireEvent.click(await screen.findByRole("button", { name: "Use 1: Router" }))

    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith(enMessages.inventory.actions.insufficient))
    expect(undoToast.show).not.toHaveBeenCalled()
  })

  it("restocks one from the list", async () => {
    vi.mocked(inventoryApi.adjustInventory).mockResolvedValue({ id: "move-3", quantity: 2 } as never)
    renderClient()

    fireEvent.click(await screen.findByRole("button", { name: "Restock 1: Router" }))

    await waitFor(() =>
      expect(inventoryApi.adjustInventory).toHaveBeenCalledWith("item-1", expect.objectContaining({ reason: "restock" }), "jwt"),
    )
    await waitFor(() => expect(undoToast.show).toHaveBeenCalledWith("Restocked 1: Router. Now 2", expect.anything()))
  })

  it("offers AI search and photo intake only when the server has AI configured", async () => {
    aiStatus.enabled = false
    const off = renderClient()
    expect(await screen.findByText("Router")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: enMessages.ai.search.toggle })).not.toBeInTheDocument()
    off.unmount()

    aiStatus.enabled = true
    renderClient()
    expect(await screen.findAllByRole("button", { name: enMessages.ai.search.toggle })).not.toHaveLength(0)
  })

  it("does not repeat the add button beside the first-run empty state", async () => {
    vi.mocked(itemsApi.listItems).mockResolvedValue({ items: [], total: 0, page: 1, per_page: 20 })
    renderClient()

    expect(await screen.findByRole("link", { name: "Add your first item" })).toHaveAttribute("href", "/items/new")
    expect(screen.queryByRole("link", { name: "New item" })).not.toBeInTheDocument()
  })
})

describe("ItemsListClient read-only viewer (Phase 30)", () => {
  beforeEach(() => {
    replace.mockReset()
    searchParamsRef.current = new URLSearchParams()
    vi.restoreAllMocks()
    vi.spyOn(itemsApi, "listItems").mockResolvedValue({
      items: [item("item-1", "Router")],
      total: 1,
      page: 1,
      per_page: 20,
    })
  })

  afterEach(() => {
    useAuthStore.setState({ accessToken: null, user: null })
  })

  it("hides create entry points and selection for viewers", async () => {
    useAuthStore.setState({ accessToken: "jwt", user: { id: "viewer-1", is_read_only: true } as never })
    renderClient()

    expect(await screen.findByText("Router")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "New item" })).not.toBeInTheDocument()
    expect(screen.queryByRole("checkbox", { name: "Select all items" })).not.toBeInTheDocument()
    expect(screen.queryByRole("checkbox", { name: "Select Router" })).not.toBeInTheDocument()
  })

  it("hides the empty-state CTA for viewers", async () => {
    vi.mocked(itemsApi.listItems).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      per_page: 20,
    })
    useAuthStore.setState({ accessToken: "jwt", user: { id: "viewer-1", is_read_only: true } as never })
    renderClient()

    expect(await screen.findByText("No items yet.")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Add your first item" })).not.toBeInTheDocument()
  })

  it("keeps create entry points and selection for writers (zero regression)", async () => {
    useAuthStore.setState({ accessToken: "jwt", user: { id: "writer-1", is_read_only: false } as never })
    renderClient()

    expect(await screen.findByText("Router")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "New item" })).toBeInTheDocument()
    expect(screen.getByRole("checkbox", { name: "Select all items" })).toBeInTheDocument()
  })
})
