import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import { itemFixture } from "@/lib/api/fixtures"
import enMessages from "@/messages/en.json"

import ItemTrashPage from "./page"

const api = vi.hoisted(() => ({ list: vi.fn(), restore: vi.fn(), purge: vi.fn() }))
vi.mock("@/lib/api/items", () => ({
  listDeletedItems: (...args: unknown[]) => api.list(...args),
  restoreItem: (...args: unknown[]) => api.restore(...args),
  purgeItem: (...args: unknown[]) => api.purge(...args),
}))
vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => "jwt",
  useCurrentUser: () => ({ id: "owner-1", is_read_only: false }),
}))
vi.mock("@/lib/auth/use-readonly", () => ({ useReadOnly: () => false }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <ItemTrashPage />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  api.list.mockResolvedValue({
    items: [itemFixture({ id: "a", name: "Old kettle" }), itemFixture({ id: "b", name: "Spare cable" })],
    total: 2,
    page: 1,
    per_page: 20,
  })
  api.restore.mockResolvedValue(undefined)
  api.purge.mockResolvedValue(undefined)
})

// RO-18：永久刪除無法復原，要有寫出物品名稱的確認對話框
describe("ItemTrashPage permanent delete", () => {
  it("asks before deleting forever, naming the item, and deletes only after confirming", async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole("button", { name: "Delete Old kettle forever" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent("Delete “Old kettle” forever?")
    expect(dialog).toHaveTextContent("cannot be restored")
    expect(api.purge).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole("button", { name: "Delete forever" }))

    await waitFor(() => expect(api.purge).toHaveBeenCalledWith("a", "jwt"))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("“Old kettle” was deleted forever"))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument())
    // 那一列不在了：焦點到頁面標題，不掉到 body
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus())
  })

  it("keeps the item when the dialog is cancelled", async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole("button", { name: "Delete Spare cable forever" }))
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keep in trash" }))

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument())
    expect(api.purge).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete Spare cable forever" })).toHaveFocus())
  })

  it("explains when the item is no longer in the trash", async () => {
    api.purge.mockRejectedValue(new ApiError(404, { detail: "item not found" }))
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole("button", { name: "Delete Old kettle forever" }))
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete forever" }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(enMessages.items.trash.alreadyRestored))
  })

  it("still restores an item without a confirmation", async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole("button", { name: "Restore Old kettle" }))

    await waitFor(() => expect(api.restore).toHaveBeenCalledWith("a", "jwt"))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  })
})
