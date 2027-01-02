import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"
import type { ItemFormValues } from "@/components/items/item-form"

import EditItemPage from "./page"
import { offlineQueue, clearEditingPending, editPending, useOfflineState } from "@/lib/offline/runtime"
import { ApiError, NetworkError } from "@/lib/api/client"
import { listItemCustomValues, saveItemCustomValues } from "@/lib/api/customization"
import { OfflineStorageError, type PendingItem } from "@/lib/offline/storage"

const push = vi.hoisted(() => vi.fn())
const updateMock = vi.hoisted(() => vi.fn())
const enableBatchesMock = vi.hoisted(() => vi.fn())

const itemFixture = {
  id: "item-1",
  name: "Batteries",
  description: null,
  quantity: 5,
  min_quantity: null,
  track_batches: false,
  notes: null,
  is_favorite: false,
  image_id: null,
  warehouse_id: null,
  owner_id: "user_1",
  owner_username: "owner",
  can_edit: true,
  loans_active: 0,
  loan_overdue: false,
  created_at: "2026-06-19T00:00:00Z",
  updated_at: "2026-06-19T00:00:00Z",
  category: null,
  location: null,
  tags: [],
}

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "item-1" }),
  useRouter: () => ({ push }),
}))

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const formMocks = vi.hoisted(() => ({ failed: vi.fn() }))
// 真的表單會接住 onSubmit 丟出的錯誤並顯示在欄位或表單頂端；這裡只記下丟出了什麼
vi.mock("@/components/items/item-form", () => ({
  ItemFormMessageError: class ItemFormMessageError extends Error {},
  ItemForm: (props: {
    defaultValues: ItemFormValues
    onSubmit: (values: ItemFormValues) => Promise<void>
    trackBatches?: boolean
    trackBatchesLocked?: boolean
    onTrackBatchesChange?: (value: boolean) => void
    hidden?: string[]
    customFields?: unknown[]
  }) => (
    <div>
      <span data-testid="hidden-fields">{(props.hidden ?? []).join(",")}</span>
      <span data-testid="custom-field-count">{props.customFields?.length ?? 0}</span>
      <span data-testid="item-name">{props.defaultValues.name}</span>
      <span data-testid="custom-value">{String(props.defaultValues.custom_values["1"] ?? "")}</span>
      <span data-testid="tracking">{String(props.trackBatches)}</span>
      <span data-testid="locked">{String(props.trackBatchesLocked)}</span>
      <button type="button" onClick={() => props.onTrackBatchesChange?.(true)}>
        enable-tracking
      </button>
      <button
        type="button"
        onClick={() =>
          void props.onSubmit({
            name: "Spare batteries",
            description: "",
            category_id: null,
            location_id: null,
            quantity: 5,
            notes: "",
            image_id: null,
            tag_names: [],
            custom_values: { "1": "local" },
          }).catch(formMocks.failed)
        }
      >
        submit-item
      </button>
    </div>
  ),
}))

vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => "jwt",
}))

vi.mock("@/lib/api/items", () => ({ getItem: vi.fn(async () => itemFixture) }))
vi.mock("@/lib/hooks/use-items", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/hooks/use-items")>(),
  useUpdateItem: () => ({ isPending: false, mutateAsync: updateMock }),
}))

vi.mock("@/lib/hooks/use-batches", () => ({
  useEnableBatches: () => ({ isPending: false, mutateAsync: enableBatchesMock }),
}))

vi.mock("@/lib/hooks/use-categories", () => ({
  useCategories: () => ({ data: [] }),
}))

vi.mock("@/lib/hooks/use-locations", () => ({
  useLocations: () => ({ data: [] }),
}))

vi.mock("@/lib/hooks/use-tags", () => ({
  useTags: () => ({ data: [] }),
}))

vi.mock("@/lib/api/customization", () => ({
  listCustomFields: vi.fn().mockResolvedValue([]),
  listItemCustomValues: vi.fn().mockResolvedValue([]),
  saveItemCustomValues: vi.fn(),
}))

function renderPage(queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: Infinity } },
})) {
  const view = render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <EditItemPage />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
  return { ...view, queryClient }
}

describe("EditItemPage batch tracking", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    updateMock.mockResolvedValue({ updated_at: "2026-06-19T00:00:01Z" })
    enableBatchesMock.mockResolvedValue({})
  })

  // RO-21：開關跟其他欄位一樣，按「儲存變更」才送出；按取消就什麼都沒變
  it("does not call the API when the switch is flipped, and enables tracking after the save", async () => {
    renderPage()

    fireEvent.click(await screen.findByRole("button", { name: "enable-tracking" }))

    await waitFor(() => expect(screen.getByTestId("tracking")).toHaveTextContent("true"))
    expect(screen.getByTestId("locked")).toHaveTextContent("false")
    expect(enableBatchesMock).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "submit-item" }))

    await waitFor(() => expect(enableBatchesMock).toHaveBeenCalledWith())
    expect(updateMock.mock.invocationCallOrder[0] ?? 0).toBeLessThan(enableBatchesMock.mock.invocationCallOrder[0] ?? 0)
    await waitFor(() => expect(push).toHaveBeenCalledWith("/items/item-1"))
  })

  it("keeps the form and explains when enabling tracking fails after the save", async () => {
    enableBatchesMock.mockRejectedValue(new Error("boom"))

    renderPage()

    fireEvent.click(await screen.findByRole("button", { name: "enable-tracking" }))
    fireEvent.click(screen.getByRole("button", { name: "submit-item" }))

    await waitFor(() => expect(formMocks.failed).toHaveBeenCalled())
    expect(push).not.toHaveBeenCalled()
  })
})

describe("EditItemPage stale-write protection (RO-04)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    updateMock.mockResolvedValue({ updated_at: "2026-06-19T00:00:01Z" })
  })

  it("sends only the fields that changed, with the version the form was loaded from", async () => {
    renderPage()

    fireEvent.click(await screen.findByRole("button", { name: "submit-item" }))

    await waitFor(() => expect(updateMock).toHaveBeenCalled())
    // 數量、備註等沒動的欄位不送：伺服器不會去碰別人剛改的內容
    expect(updateMock).toHaveBeenCalledWith({
      body: { name: "Spare batteries" },
      ifMatch: "2026-06-19T00:00:00Z",
    })
  })

  it("on 412 keeps the input, shows what the other person changed, and retries with the new version", async () => {
    const current = { ...itemFixture, name: "Renamed elsewhere", quantity: 3, updated_at: "2026-06-20T08:00:00Z" }
    updateMock.mockRejectedValueOnce(new ApiError(412, { detail: { code: "item_modified", current } }))

    renderPage()
    fireEvent.click(await screen.findByRole("button", { name: "submit-item" }))

    const panel = await screen.findByTestId("edit-conflict")
    expect(panel).toHaveTextContent("Someone else just changed this item")
    expect(panel).toHaveTextContent("Batteries → Renamed elsewhere")
    expect(panel).toHaveTextContent("5 → 3")
    expect(formMocks.failed).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining("your changes are not saved yet"),
    }))
    expect(push).not.toHaveBeenCalled()
    // 表單沒有被換掉：還是使用者載入時的那一份
    expect(screen.getByTestId("item-name")).toHaveTextContent("Batteries")

    fireEvent.click(screen.getByRole("button", { name: "submit-item" }))

    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(2))
    expect(updateMock).toHaveBeenLastCalledWith({
      body: { name: "Spare batteries" },
      ifMatch: "2026-06-20T08:00:00Z",
    })
    await waitFor(() => expect(push).toHaveBeenCalledWith("/items/item-1"))
  })

  it("can drop the local changes and continue from the server's current values", async () => {
    const current = { ...itemFixture, name: "Renamed elsewhere", updated_at: "2026-06-20T08:00:00Z" }
    updateMock.mockRejectedValueOnce(new ApiError(412, { detail: { code: "item_modified", current } }))

    renderPage()
    fireEvent.click(await screen.findByRole("button", { name: "submit-item" }))
    await screen.findByTestId("edit-conflict")

    fireEvent.click(screen.getByRole("button", { name: "Discard my changes and use the current values" }))

    await waitFor(() => expect(screen.getByTestId("item-name")).toHaveTextContent("Renamed elsewhere"))
    expect(screen.queryByTestId("edit-conflict")).not.toBeInTheDocument()
  })
})

// RO-07：家庭的編輯者可以改家人分享的物品；能不能改看 can_edit
describe("EditItemPage shared item (RO-07)", () => {
  const original = { ...itemFixture }
  beforeEach(() => {
    vi.clearAllMocks()
    updateMock.mockResolvedValue({ updated_at: "2026-06-19T00:00:01Z" })
    useAuthStore.setState({ accessToken: "jwt", user: { id: "editor-1", is_read_only: false } as never })
  })
  afterEach(() => {
    Object.assign(itemFixture, original)
    useAuthStore.setState({ accessToken: null, user: null })
  })

  it("lets an editor save content but hides owner-only fields and skips custom values", async () => {
    Object.assign(itemFixture, { hide_cost: true })
    renderPage()

    fireEvent.click(await screen.findByRole("button", { name: "submit-item" }))

    expect(screen.getByTestId("shared-edit-notice")).toHaveTextContent("owner shared this item")
    expect(screen.getByTestId("hidden-fields")).toHaveTextContent("image,tracking,cost")
    expect(screen.getByTestId("custom-field-count")).toHaveTextContent("0")
    await waitFor(() => expect(push).toHaveBeenCalledWith("/items/item-1"))
    expect(updateMock).toHaveBeenCalledWith({ body: { name: "Spare batteries" }, ifMatch: "2026-06-19T00:00:00Z" })
    expect(saveItemCustomValues).not.toHaveBeenCalled()
  })

  it("shows no form when the server says the item cannot be edited", async () => {
    Object.assign(itemFixture, { can_edit: false })
    renderPage()

    expect(await screen.findByTestId("edit-not-allowed")).toHaveTextContent("owner shared this item and you can only view it")
    expect(screen.queryByRole("button", { name: "submit-item" })).not.toBeInTheDocument()
  })
})

describe("EditItemPage read-only viewer (Phase 30)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    updateMock.mockResolvedValue({})
  })

  afterEach(() => {
    useAuthStore.setState({ accessToken: null, user: null })
  })

  it("blocks the edit form for viewers and links back to the item", async () => {
    useAuthStore.setState({
      accessToken: "jwt",
      user: { id: "viewer-1", is_read_only: true } as never,
    })
    renderPage()

    expect(await screen.findByTestId("viewer-notice")).toBeInTheDocument()
    expect(screen.getByText("Viewers cannot edit")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "submit-item" })).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Back to item" })).toHaveAttribute(
      "href",
      "/items/item-1",
    )
  })

  it("renders the form for writers (zero regression)", async () => {
    useAuthStore.setState({
      accessToken: "jwt",
      user: { id: "writer-1", is_read_only: false } as never,
    })
    renderPage()

    expect(await screen.findByRole("button", { name: "submit-item" })).toBeInTheDocument()
    expect(screen.queryByTestId("viewer-notice")).not.toBeInTheDocument()
  })
})


describe("Phase 52 offline edit", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clearEditingPending()
    useOfflineState.setState({ rows: [], error: null })
    useAuthStore.setState({ user: { id: "user_1", is_read_only: false } as never, accessToken: "jwt" })
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
  })
  afterEach(() => { vi.restoreAllMocks(); clearEditingPending(); useOfflineState.setState({ rows: [], error: null }) })
  it("shows queued edits and restores the last server values when the edit is discarded offline", async () => {
    vi.mocked(listItemCustomValues).mockResolvedValueOnce([{ custom_field_id: 1, value: "original" }])
    const save = vi.spyOn(offlineQueue, "save").mockImplementation(async (row) => {
      useOfflineState.setState({ rows: [row] })
    })
    const { queryClient, unmount } = renderPage()
    fireEvent.click(await screen.findByRole("button", { name: "submit-item" }))
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ kind: "update", item_id: "item-1", base_updated_at: itemFixture.updated_at, owner_user_id: "user_1", values: expect.objectContaining({ name: "Spare batteries" }) })))
    expect(updateMock).not.toHaveBeenCalled()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(enMessages.offline.saved))
    expect(screen.getByTestId("item-name")).toHaveTextContent("Spare batteries")
    expect(screen.getByTestId("custom-value")).toHaveTextContent("local")
    // 離線時導頁需要連線抓頁面資料，會失敗：留在表單上。
    expect(push).not.toHaveBeenCalled()

    unmount()
    act(() => useOfflineState.setState({ rows: [] }))
    renderPage(queryClient)
    expect(await screen.findByTestId("item-name")).toHaveTextContent("Batteries")
    expect(screen.getByTestId("custom-value")).toHaveTextContent("original")
    expect(listItemCustomValues).toHaveBeenCalledTimes(1)
  })
  it.each(["network", "http"])("only queues %s failure after an online submit", async (kind) => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true)
    const save = vi.spyOn(offlineQueue, "save").mockResolvedValue()
    updateMock.mockRejectedValueOnce(kind === "network" ? new NetworkError("offline") : new ApiError(422, null))
    renderPage()
    fireEvent.click(await screen.findByRole("button", { name: "submit-item" }))
    await waitFor(() => expect(updateMock).toHaveBeenCalled())
    if (kind === "network") await waitFor(() => expect(save).toHaveBeenCalled())
    else { await waitFor(() => expect(formMocks.failed).toHaveBeenCalledWith(expect.any(ApiError))); expect(save).not.toHaveBeenCalled() }
  })
  it("keeps the form when device storage fails and shows a useful error", async () => {
    vi.spyOn(offlineQueue, "save").mockRejectedValue(new OfflineStorageError("quota"))
    renderPage()
    fireEvent.click(await screen.findByRole("button", { name: "submit-item" }))
    await waitFor(() => expect(formMocks.failed).toHaveBeenCalledWith(expect.objectContaining({ message: enMessages.offline.quota })))
    expect(push).not.toHaveBeenCalled()
  })
  it("resending a failed update replaces its identity and original base, and offline tracking does not call the API", async () => {
    const draft: PendingItem = { client_id: "original-key", owner_user_id: "user_1", kind: "update", item_id: "item-1", base_updated_at: "original-base", created_at: "original-date", attempts: 0, error_code: "location", status: "failed", trackBatches: false, customFields: [], values: { name: "offline", quantity: 5, category_id: null, location_id: null, tag_names: [], custom_values: {} } }
    editPending(draft)
    useOfflineState.setState({ rows: [draft] })
    const save = vi.spyOn(offlineQueue, "save").mockResolvedValue()
    renderPage()
    fireEvent.click(await screen.findByRole("button", { name: "enable-tracking" }))
    expect(enableBatchesMock).not.toHaveBeenCalled()
    expect(screen.getByText(enMessages.offline.unsyncedChanges)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "submit-item" }))
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ client_id: "original-key", base_updated_at: "original-base", created_at: "original-date", status: "pending" })))
  })
})
