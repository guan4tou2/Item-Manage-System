import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError, apiFetch } from "@/lib/api/client"
import enMessages from "@/messages/en.json"

import { SharePreviewDialog, type SharePreview } from "./share-preview-dialog"

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api/client")>(),
  apiFetch: vi.fn(),
}))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "token" }))
const online = vi.hoisted(() => vi.fn(() => true))
vi.mock("@/lib/offline/runtime", () => ({ useOnline: online }))
vi.mock("@/lib/preferences/use-preferences", () => ({ usePreferences: () => ({ data: { currency: "TWD" } }) }))

const preview: SharePreview = {
  household_name: "Home",
  items: [{
    id: "item", updated_at: "2026-12-12T00:00:00Z", owner_username: "owner",
    name: "Blanket", description: "Wool", barcode: null, quantity: 1, unit: "piece",
    category: null, location: null, tags: [], image_id: null,
    cost: null, notes: null, hide_cost: true, hide_notes: true,
  }],
}

function renderDialog(confirm: (data: SharePreview) => Promise<void> | void, offlineDraft?: SharePreview) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <SharePreviewDialog request={{ household_id: "group", item_ids: ["item"] }} offlineDraft={offlineDraft}
          onClose={() => {}} onConfirm={confirm} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("SharePreviewDialog", () => {
  beforeEach(() => {
    online.mockReturnValue(true)
    vi.mocked(apiFetch).mockReset()
  })
  it("shows the household projection and waits for explicit confirmation", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce(Response.json(preview))
    const confirm = vi.fn()
    renderDialog(confirm)

    const dialog = screen.getByRole("dialog", { name: "What household members will see" })
    await within(dialog).findByText("Members of Home will be able to see these item details.")
    expect(within(dialog).getAllByText("Hidden from household members")).toHaveLength(2)
    expect(confirm).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm sharing" }))
    expect(confirm).toHaveBeenCalledWith(preview)
  })

  it("requires a fresh preview when the item changed after review", async () => {
    const refreshed = { ...preview, items: [{ ...preview.items[0], name: "New blanket" }] }
    vi.mocked(apiFetch).mockResolvedValueOnce(Response.json(preview)).mockResolvedValueOnce(Response.json(refreshed))
    const confirm = vi.fn().mockRejectedValueOnce(new ApiError(412, {}))
    renderDialog(confirm)
    await screen.findByRole("heading", { name: "Blanket" })

    fireEvent.click(screen.getByRole("button", { name: "Confirm sharing" }))
    await screen.findByText("An item changed. Refresh the preview before sharing.")
    expect(screen.getByRole("button", { name: "Confirm sharing" })).toBeDisabled()

    fireEvent.click(screen.getByRole("button", { name: "Refresh preview" }))
    await screen.findByRole("heading", { name: "New blanket" })
    fireEvent.click(screen.getByRole("button", { name: "Confirm sharing" }))
    expect(confirm).toHaveBeenLastCalledWith(refreshed)
  })

  it("previews an offline draft without requesting a server preview", () => {
    online.mockReturnValue(false)
    const confirm = vi.fn()
    renderDialog(confirm, preview)
    expect(screen.getByText("This preview uses your offline draft. Sharing syncs when you reconnect.")).toBeInTheDocument()
    expect(apiFetch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Confirm sharing" }))
    expect(confirm).toHaveBeenCalledWith(preview)
  })

})
