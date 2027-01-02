import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as customizationApi from "@/lib/api/customization"
import * as itemsApi from "@/lib/api/items"
import enMessages from "@/messages/en.json"

import ItemDetailPage from "./page"
import { offlineQueue, useOfflineState } from "@/lib/offline/runtime"
import { ApiError, NetworkError } from "@/lib/api/client"
import { toast } from "sonner"

const push = vi.hoisted(() => vi.fn())
const itemState = vi.hoisted(() => ({ overrides: {} as Record<string, unknown> }))
const deleteMock = vi.hoisted(() => vi.fn())

vi.mock("@/components/inventory/inventory-actions", () => ({ InventoryActions: () => null }))
vi.mock("@/components/inventory/inventory-insights", () => ({ InventoryInsights: () => null }))
vi.mock("@/components/home/reminders", () => ({ Reminders: () => null }))
vi.mock("@/components/shopping/add-to-shopping-button", () => ({ ItemShoppingAction: () => null }))
const undoToast = vi.hoisted(() => ({ show: vi.fn() }))
vi.mock("@/components/common/undo-toast", () => ({ showUndoToast: undoToast.show }))
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "item-1" }),
  useRouter: () => ({ push }),
}))

vi.mock("@/components/collaboration/loan-card", () => ({
  LoanCard: ({ canDeleteRecords }: { canDeleteRecords?: boolean }) => (
    <div data-testid="loan-card" data-can-delete={String(canDeleteRecords)}>Loan card</div>
  ),
}))

vi.mock("@/components/collaboration/new-transfer-dialog", () => ({
  NewTransferDialog: () => <button type="button">Transfer</button>,
}))

vi.mock("@/components/items/favorite-button", () => ({
  FavoriteButton: () => <button type="button">Favorite</button>,
}))

const authState = { user: { id: "owner-1", is_read_only: false } }

vi.mock("@/lib/auth/auth-store", () => ({
  useAuthStore: (selector: (state: { user: { id: string; is_read_only: boolean } }) => unknown) =>
    selector(authState),
}))

vi.mock("@/components/items/batch-section", () => ({
  BatchSection: ({ canEdit }: { canEdit: boolean }) => (
    <div data-testid="batch-section" data-can-edit={String(canEdit)} />
  ),
}))

vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => "jwt",
}))

vi.mock("@/lib/hooks/use-items", () => ({
  useDeleteItem: () => ({ isPending: false, mutateAsync: deleteMock }),
  useUpdateItem: () => ({ mutate: vi.fn(), isPending: false }),
  useItem: () => ({
    data: {
      id: "item-1",
      name: "Network switch",
      description: "Rack switch",
      barcode: "4710085200016",
      quantity: 2,
      min_quantity: null,
      notes: "Keep warranty card",
      is_favorite: false,
      track_batches: true,
      image_id: null,
      warehouse_id: null,
      owner_id: "owner-1",
      owner_username: "owner",
      can_edit: true,
      loans_active: 0,
      loan_overdue: false,
      created_at: "2026-06-19T00:00:00Z",
      updated_at: "2026-06-19T00:00:00Z",
      category: null,
      location: {
        id: 4,
        parent_id: 3,
        name: "抽屜",
        kind: null,
        sort_order: 0,
        floor_plan_image_id: null,
        path: "1F / 廚房 / 上櫃 / 抽屜",
      },
      tags: [
        { id: 1, name: "network" },
        { id: 2, name: "rack" },
      ],
      ...itemState.overrides,
    },
    isError: false,
    isLoading: false,
  }),
}))

vi.mock("@/lib/api/customization", () => ({
  createItemTemplate: vi.fn().mockResolvedValue({
    id: 10,
    name: "Network switch template",
    payload: {},
    created_at: "2026-06-19T00:00:00Z",
  }),
  listCustomFields: vi.fn().mockResolvedValue([
    { id: 7, name: "Serial number", field_type: "text", created_at: "2026-06-19T00:00:00Z" },
  ]),
  listItemCustomValues: vi.fn().mockResolvedValue([
    { custom_field_id: 7, value: "SN-123" },
  ]),
}))

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      mutations: { retry: false },
      queries: { retry: false },
    },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <ItemDetailPage />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("ItemDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("saves the current item as a reusable template", async () => {
    renderPage()

    expect(await screen.findByText("SN-123")).toBeInTheDocument()
    const saveAsTemplateButton = screen.getByRole("button", { name: "Save as template" })
    expect(saveAsTemplateButton.parentElement).toHaveClass("flex-wrap")
    fireEvent.click(saveAsTemplateButton)

    await waitFor(() => {
      expect(customizationApi.createItemTemplate).toHaveBeenCalledWith(
        {
          name: "Network switch template",
          payload: {
            name: "Network switch",
            description: "Rack switch",
            quantity: 2,
            notes: "Keep warranty card",
            tag_names: ["network", "rack"],
            custom_values: {
              "7": "SN-123",
            },
          },
        },
        "jwt",
      )
    })
  })

  it("saves the custom values currently shown for a queued edit", async () => {
    useOfflineState.setState({ rows: [{
      kind: "update", item_id: "item-1", owner_user_id: "owner-1", client_id: "draft",
      created_at: "2026-06-19T00:00:00Z", status: "pending", attempts: 0, error_code: null,
      customFields: [], trackBatches: true,
      values: { name: "Network switch", quantity: 2, category_id: null, location_id: null, tag_names: [], custom_values: { "7": "SN-local" } },
    }] })
    const { unmount } = renderPage()
    try {
      expect(await screen.findByText("SN-local")).toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: "Save as template" }))
      await waitFor(() => expect(customizationApi.createItemTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ payload: expect.objectContaining({ custom_values: { "7": "SN-local" } }) }),
        "jwt",
      ))
    } finally {
      unmount()
      useOfflineState.setState({ rows: [] })
    }
  })

  it("copies the barcode to the clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })

    renderPage()

    expect(await screen.findByText("4710085200016")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Copy barcode" }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("4710085200016"))
  })

  it("shows a Code128 barcode image next to the barcode value (Phase 37)", async () => {
    renderPage()

    const holder = await screen.findByTestId("label-barcode")
    await waitFor(() => expect(holder.querySelector("svg")).not.toBeNull())
  })

  it("shows the location breadcrumb truncated in the middle", async () => {
    renderPage()

    const path = await screen.findByTestId("item-location-path")
    expect(path).toHaveTextContent("…")
    expect(path).toHaveAttribute("title", "1F / 廚房 / 上櫃 / 抽屜")
  })

})

describe("ItemDetailPage read-only viewer (Phase 30)", () => {
  beforeEach(() => {
    authState.user = { id: "owner-1", is_read_only: true }
  })

  afterEach(() => {
    authState.user = { id: "owner-1", is_read_only: false }
  })

  it("hides all write actions and shows the sticky viewer notice", async () => {
    renderPage()

    expect(await screen.findByTestId("viewer-item-notice")).toHaveTextContent(
      "You are a viewer",
    )
    expect(screen.queryByRole("button", { name: "Favorite" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Transfer" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Save as template" }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Edit" })).not.toBeInTheDocument()
    expect(screen.queryByText("Loan card")).not.toBeInTheDocument()
    expect(screen.getByTestId("batch-section")).toHaveAttribute("data-can-edit", "false")
    // 列印標籤為讀取性操作，維持可用（登錄決策）
    expect(screen.getByRole("link", { name: "Print label" })).toBeInTheDocument()
  })

  it("keeps all write actions for writers (zero regression)", async () => {
    authState.user = { id: "owner-1", is_read_only: false }
    renderPage()

    expect(await screen.findByRole("link", { name: "Edit" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Favorite" })).toBeInTheDocument()
    expect(screen.getByText("Loan card")).toBeInTheDocument()
    expect(screen.getByTestId("batch-section")).toHaveAttribute("data-can-edit", "true")
    expect(screen.queryByTestId("viewer-item-notice")).not.toBeInTheDocument()
  })
})


describe("ItemDetailPage loans (RO-13)", () => {
  afterEach(() => { itemState.overrides = {} })

  it("marks an overdue loan beside the item name from the item's own fields", async () => {
    itemState.overrides = { loans_active: 1, loan_due: "2020-01-01", loan_overdue: true }
    renderPage()

    expect(await screen.findByTestId("loan-overdue")).toHaveTextContent("Loan overdue")
  })

  it("says when the item is on loan and when it is due back", async () => {
    itemState.overrides = { loans_active: 1, loan_due: "2999-01-05", loan_overdue: false }
    renderPage()

    expect(await screen.findByTestId("loan-active")).toHaveTextContent(/On loan, due back .*2999/)
    expect(screen.queryByTestId("loan-overdue")).not.toBeInTheDocument()
  })

  it("shows no loan mark when nothing is lent out", async () => {
    renderPage()

    await screen.findByRole("link", { name: "Edit" })
    expect(screen.queryByTestId("loan-overdue")).not.toBeInTheDocument()
    expect(screen.queryByTestId("loan-active")).not.toBeInTheDocument()
  })
})

// RO-07：能不能改看伺服器給的 can_edit，不再比對擁有者
describe("ItemDetailPage shared item (RO-07)", () => {
  afterEach(() => {
    itemState.overrides = {}
    authState.user = { id: "owner-1", is_read_only: false }
  })

  it("lets a family editor edit, adjust and lend, but keeps owner-only actions hidden", async () => {
    authState.user = { id: "editor-1", is_read_only: false }
    itemState.overrides = { can_edit: true, can_delete: false, household_id: "group-1" }
    renderPage()

    expect(await screen.findByRole("link", { name: "Edit" })).toBeInTheDocument()
    expect(screen.getByTestId("shared-item-notice")).toHaveTextContent("Shared by owner")
    expect(screen.getByTestId("loan-card")).toHaveAttribute("data-can-delete", "false")
    expect(screen.queryByRole("button", { name: "Favorite" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Move to Trash" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Transfer" })).not.toBeInTheDocument()
    expect(screen.getByTestId("batch-section")).toHaveAttribute("data-can-edit", "true")
  })

  it("lets a family admin move a shared item to Trash but not transfer it", async () => {
    authState.user = { id: "admin-1", is_read_only: false }
    itemState.overrides = { can_edit: true, can_delete: true, household_id: "group-1" }
    renderPage()

    expect(await screen.findByRole("button", { name: "Move to Trash" })).toBeInTheDocument()
    expect(screen.getByTestId("loan-card")).toHaveAttribute("data-can-delete", "true")
    expect(screen.queryByRole("button", { name: "Transfer" })).not.toBeInTheDocument()
  })

  it("is read-only for a member the server says cannot edit", async () => {
    authState.user = { id: "viewer-1", is_read_only: false }
    itemState.overrides = { can_edit: false, can_delete: false, household_id: "group-1" }
    renderPage()

    await screen.findByTestId("batch-section")
    expect(screen.queryByRole("link", { name: "Edit" })).not.toBeInTheDocument()
    expect(screen.queryByTestId("loan-card")).not.toBeInTheDocument()
    expect(screen.queryByTestId("shared-item-notice")).not.toBeInTheDocument()
  })
})

describe("Phase 52 offline delete", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authState.user = { id: "owner-1", is_read_only: false }
    useOfflineState.setState({ rows: [], error: null })
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
  })
  afterEach(() => { vi.restoreAllMocks(); useOfflineState.setState({ rows: [], error: null }) })
  // 移到垃圾桶可以復原（線上有「復原」toast，離線可在待同步捨棄），所以不再跳確認框
  async function moveToTrash() {
    fireEvent.click(await screen.findByRole("button", { name: "Move to Trash" }))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  }
  it("queues deletion and stays on the page while offline", async () => {
    const save = vi.spyOn(offlineQueue, "save").mockResolvedValue()
    renderPage()
    await moveToTrash()
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ kind: "delete", item_id: "item-1", item_name: "Network switch", base_updated_at: "2026-06-19T00:00:00Z", owner_user_id: "owner-1" })))
    expect(deleteMock).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledWith(enMessages.offline.saved)
    expect(push).not.toHaveBeenCalled()
  })
  it.each(["network", "http"])("online %s delete error respects the queue boundary", async (kind) => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true)
    deleteMock.mockRejectedValueOnce(kind === "network" ? new NetworkError("offline") : new ApiError(403, null))
    const save = vi.spyOn(offlineQueue, "save").mockResolvedValue()
    renderPage()
    await moveToTrash()
    if (kind === "network") await waitFor(() => expect(save).toHaveBeenCalled())
    else { await waitFor(() => expect(toast.error).toHaveBeenCalledWith(enMessages.errors.forbidden)); expect(save).not.toHaveBeenCalled() }
    expect(undoToast.show).not.toHaveBeenCalled()
  })
  it("moves the item to Trash, returns to the list and offers undo", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true)
    deleteMock.mockResolvedValueOnce(undefined)
    const restore = vi.spyOn(itemsApi, "restoreItem").mockResolvedValue(undefined)
    renderPage()
    await moveToTrash()

    await waitFor(() => expect(push).toHaveBeenCalledWith("/items"))
    expect(undoToast.show).toHaveBeenCalledWith("Moved Network switch to Trash", expect.objectContaining({ undoLabel: "Undo" }))
    await act(async () => { await undoToast.show.mock.calls[0]![1].onUndo() })
    expect(restore).toHaveBeenCalledWith("item-1", "jwt")
  })
})
