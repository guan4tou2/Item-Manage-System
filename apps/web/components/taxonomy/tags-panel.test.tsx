import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"

import { TagsPanel } from "./tags-panel"

const hooks = vi.hoisted(() => ({
  list: vi.fn(),
  rename: vi.fn(),
  merge: vi.fn(),
  remove: vi.fn(),
  prune: vi.fn(),
}))

vi.mock("@/lib/hooks/use-tags", () => ({
  useTagsWithCounts: () => hooks.list(),
  useRenameTag: () => ({ mutateAsync: hooks.rename, isPending: false }),
  useMergeTag: () => ({ mutateAsync: hooks.merge, isPending: false }),
  useDeleteTag: () => ({ mutateAsync: hooks.remove, isPending: false }),
  usePruneOrphanTags: () => ({ mutateAsync: hooks.prune, isPending: false }),
}))
vi.mock("@/lib/hooks/use-groups", () => ({ useGroups: () => ({ data: [] }) }))

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const query = (data: unknown, extra: Record<string, unknown> = {}) => ({
  data,
  isLoading: false,
  isError: false,
  isFetching: false,
  error: null,
  refetch: vi.fn(),
  ...extra,
})

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <TagsPanel />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string, item: string) {
  await user.click(screen.getByRole("button", { name: `More actions for ${name}` }))
  await user.click(await screen.findByRole("menuitem", { name: item }))
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn()
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
})

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({ accessToken: "jwt", user: { id: "u1", username: "maya", is_read_only: false } as never })
  hooks.list.mockReturnValue(
    query([
      { id: 1, name: "home", item_count: 3 },
      { id: 2, name: "travel", item_count: 0 },
    ]),
  )
  hooks.rename.mockResolvedValue({ id: 1, name: "house" })
  hooks.merge.mockResolvedValue({ reassigned_item_count: 3 })
  hooks.remove.mockResolvedValue(undefined)
  hooks.prune.mockResolvedValue({ deleted_count: 1 })
})

describe("TagsPanel", () => {
  it("summarises the tags in words and shows usage as plain text", () => {
    renderPanel()
    expect(screen.getByText("2 tags. 1 is not used by any item.")).toBeInTheDocument()
    const rows = within(screen.getByRole("list", { name: "Tags" })).getAllByRole("listitem")
    expect(rows.map((row) => row.textContent)).toEqual(["home3 items", "travelUnused"])
  })

  it("renames a tag and explains a name that is already taken", async () => {
    const user = userEvent.setup()
    renderPanel()
    await openMenu(user, "home", "Rename")
    const field = await screen.findByRole("textbox", { name: "New name for “home”" })
    await user.clear(field)
    await user.type(field, "House{Enter}")
    await waitFor(() => expect(hooks.rename).toHaveBeenCalledWith({ tagId: 1, name: "House" }))
    expect(toast.success).toHaveBeenCalledWith("Renamed to house")

    hooks.rename.mockRejectedValue(new ApiError(409, { detail: "name already exists" }))
    await openMenu(user, "home", "Rename")
    const again = await screen.findByRole("textbox", { name: "New name for “home”" })
    await user.clear(again)
    await user.type(again, "travel{Enter}")
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "A tag with this name already exists. Use another name, or merge the two.",
      ),
    )
    expect(again).toBeInTheDocument()
  })

  it("merges only after a confirmation that names both tags", async () => {
    const user = userEvent.setup()
    renderPanel()
    await openMenu(user, "home", "Merge into another tag…")
    await user.click(await screen.findByRole("combobox", { name: "Tag to merge “home” into" }))
    await user.click(await screen.findByRole("option", { name: "travel" }))
    await user.click(screen.getByRole("button", { name: "Merge" }))
    expect(hooks.merge).not.toHaveBeenCalled()

    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByRole("heading", { name: "Merge “home” into “travel”?" })).toBeInTheDocument()
    expect(dialog).toHaveTextContent("“home” is deleted and its 3 items switch to “travel”. This cannot be undone.")
    await user.click(within(dialog).getByRole("button", { name: "Merge tags" }))
    await waitFor(() => expect(hooks.merge).toHaveBeenCalledWith({ sourceId: 1, targetId: 2 }))
  })

  it("always confirms a delete and says how many items lose the tag", async () => {
    const user = userEvent.setup()
    renderPanel()
    await openMenu(user, "home", "Delete")
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByRole("heading", { name: "Delete tag “home”?" })).toBeInTheDocument()
    expect(dialog).toHaveTextContent("3 items lose this tag.")
    const confirm = within(dialog).getByRole("button", { name: "Delete tag" })
    expect(confirm.className).toContain("bg-destructive")
    await user.click(confirm)
    await waitFor(() => expect(hooks.remove).toHaveBeenCalledWith({ tagId: 1, force: true }))
  })

  it("keeps the dialog open when a delete fails", async () => {
    hooks.remove.mockRejectedValue(new Error("boom"))
    const user = userEvent.setup()
    renderPanel()
    await openMenu(user, "travel", "Delete")
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent("No items use this tag.")
    await user.click(within(dialog).getByRole("button", { name: "Delete tag" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not delete. Try again."))
    expect(screen.getByRole("alertdialog")).toBeInTheDocument()
  })

  it("removes unused tags after a confirmation", async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole("button", { name: "Remove unused tags" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByRole("heading", { name: "Delete 1 unused tag?" })).toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Delete tags" }))
    await waitFor(() => expect(hooks.prune).toHaveBeenCalled())
    expect(toast.success).toHaveBeenCalledWith("Deleted 1 unused tag")
  })

  it("explains where tags come from when there are none", () => {
    hooks.list.mockReturnValue(query([]))
    renderPanel()
    expect(screen.getByText(/No tags yet. Tags you type when adding or editing an item appear here./)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Remove unused tags" })).not.toBeInTheDocument()
  })

  it("is read-only for a read-only account", () => {
    useAuthStore.setState({ accessToken: "jwt", user: { id: "u1", username: "maya", is_read_only: true } as never })
    renderPanel()
    expect(screen.getByText("home")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /More actions/ })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Remove unused tags" })).not.toBeInTheDocument()
  })
})
