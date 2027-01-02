import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeAll, describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"
import type { TreeFlatNode } from "@/lib/locations/tree"

import { LocationDeleteDialog } from "./location-delete-dialog"

vi.mock("@/lib/hooks/use-locations", () => ({
  useLocations: () => ({
    data: [
      { id: 1, parent_id: null, name: "1F", kind: "floor", sort_order: 0, path: "1F" },
      { id: 9, parent_id: null, name: "Roof", kind: null, sort_order: 1, path: "Roof" },
    ],
    isLoading: false,
  }),
}))

const node: TreeFlatNode = {
  id: 2,
  parent_id: 1,
  name: "Kitchen",
  kind: "room",
  sort_order: 0,
  path: "1F / Kitchen",
  item_count: 3,
}

const Provider = ({ children }: { children: React.ReactNode }) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    {children}
  </NextIntlClientProvider>
)

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn()
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
})

function renderDialog(overrides: Partial<React.ComponentProps<typeof LocationDeleteDialog>> = {}) {
  const props = {
    open: true,
    onOpenChange: vi.fn(),
    node,
    itemCount: 3,
    childCount: 0,
    onDelete: vi.fn(),
    ...overrides,
  }
  return render(<LocationDeleteDialog {...props} />, { wrapper: Provider })
}

describe("LocationDeleteDialog", () => {
  it("says what is inside and offers no delete action while the location is not empty", () => {
    renderDialog({ childCount: 2 })

    const dialog = screen.getByRole("alertdialog")
    expect(screen.getByRole("heading", { name: "“Kitchen” cannot be deleted yet" })).toBeInTheDocument()
    expect(dialog).toHaveTextContent("3 items are stored here. Move them to another location first.")
    expect(dialog).toHaveTextContent("It still contains 2 locations. Move or delete them first.")
    expect(screen.queryByRole("button", { name: "Delete location" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument()
  })

  it("asks by name before deleting an empty location and keeps the dialog in the caller's hands", async () => {
    const user = userEvent.setup()
    const onDelete = vi.fn()
    const onOpenChange = vi.fn()
    renderDialog({ itemCount: 0, childCount: 0, onDelete, onOpenChange })

    expect(screen.getByRole("heading", { name: "Delete location “Kitchen”?" })).toBeInTheDocument()
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Deleting it cannot be undone.")
    const confirm = screen.getByRole("button", { name: "Delete location" })
    expect(confirm.className).toContain("bg-destructive")
    await user.click(confirm)
    expect(onDelete).toHaveBeenCalled()
    // 失敗時要留在對話框裡：由呼叫端在成功後關閉
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument()
  })

  it("moves all items to the chosen target", async () => {
    const user = userEvent.setup()
    const onMoveItems = vi.fn()
    renderDialog({ onMoveItems })

    expect(screen.getByRole("button", { name: "Move 3 items" })).toBeDisabled()
    await user.click(screen.getByLabelText("Move items to 1"))
    await user.click(await screen.findByRole("option", { name: "Roof" }))
    await user.click(screen.getByRole("button", { name: "Move 3 items" }))

    expect(onMoveItems).toHaveBeenCalledWith(9)
  })

  it("leads to the locations inside", async () => {
    const user = userEvent.setup()
    const onShowChildren = vi.fn()
    renderDialog({ itemCount: 0, childCount: 2, onShowChildren })

    await user.click(screen.getByRole("button", { name: "Show the locations inside" }))
    expect(onShowChildren).toHaveBeenCalled()
  })
})
