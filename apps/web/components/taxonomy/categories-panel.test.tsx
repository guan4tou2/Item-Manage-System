import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { categoryNodeFixture } from "@/lib/api/fixtures"
import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"

import { CategoriesPanel } from "./categories-panel"

const hooks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  groups: vi.fn(),
  listItems: vi.fn(),
}))

vi.mock("@/lib/hooks/use-categories", () => ({
  useCategories: () => hooks.list(),
  useCreateCategory: () => hooks.create(),
  useUpdateCategory: () => hooks.update(),
  useDeleteCategory: () => hooks.remove(),
}))
vi.mock("@/lib/hooks/use-groups", () => ({ useGroups: () => hooks.groups() }))
vi.mock("@/lib/api/groups", () => ({
  getGroup: async () => ({ members: [{ user_id: "u2", username: "olivia" }] }),
}))
vi.mock("@/lib/api/items", () => ({ listItems: (...args: unknown[]) => hooks.listItems(...args) }))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "jwt" }))

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const mine = { owner_id: "u1" }
const tree = [
  categoryNodeFixture({
    ...mine,
    id: 1,
    name: "Food",
    children: [
      categoryNodeFixture({ ...mine, id: 2, name: "Dry goods", parent_id: 1 }),
      categoryNodeFixture({ ...mine, id: 3, name: "Drinks", parent_id: 1 }),
    ],
  }),
  categoryNodeFixture({ ...mine, id: 4, name: "Tools" }),
]
const family = { id: "g1", name: "Chen home", is_owner: false, my_role: "editor", owner_username: "olivia", member_count: 3 }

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
        <CategoriesPanel />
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
  hooks.list.mockReturnValue(query(tree))
  hooks.create.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false })
  hooks.update.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false })
  hooks.remove.mockReturnValue({ mutate: vi.fn(), isPending: false })
  hooks.groups.mockReturnValue({ data: [] })
  hooks.listItems.mockResolvedValue({ items: [], total: 4 })
})

describe("CategoriesPanel", () => {
  it("lists categories as a nested list with one add button", () => {
    renderPanel()
    const list = screen.getByRole("list", { name: "Categories" })
    expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Food",
      "Dry goods",
      "Drinks",
      "Tools",
    ])
    expect(screen.getAllByRole("button", { name: "Add category" })).toHaveLength(1)
  })

  it("adds several categories in a row and refuses a duplicate at the same level", async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole("button", { name: "Add category" }))
    const field = screen.getByRole("textbox", { name: "Category name" })
    await user.type(field, "Medicine{Enter}")
    const create = hooks.create.mock.results[0]!.value.mutateAsync
    await waitFor(() => expect(create).toHaveBeenCalledWith({ name: "Medicine", parent_id: null, household_id: null }))
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Category name" })).toHaveValue(""))

    await user.type(screen.getByRole("textbox", { name: "Category name" }), "tools{Enter}")
    expect(await screen.findByRole("alert")).toHaveTextContent("“tools” already exists at this level")
    expect(create).toHaveBeenCalledTimes(1)
  })

  it("adds a subcategory from the row menu", async () => {
    const user = userEvent.setup()
    renderPanel()
    await openMenu(user, "Tools", "Add subcategory")
    await user.type(await screen.findByRole("textbox", { name: "Name of the subcategory of “Tools”" }), "Screws{Enter}")
    await waitFor(() =>
      expect(hooks.create.mock.results[0]!.value.mutateAsync).toHaveBeenCalledWith({ name: "Screws", parent_id: 4 }),
    )
  })

  it("renames a category in place", async () => {
    const user = userEvent.setup()
    renderPanel()
    await openMenu(user, "Drinks", "Rename")
    const field = await screen.findByRole("textbox", { name: "New name for “Drinks”" })
    expect(field).toHaveValue("Drinks")
    await user.clear(field)
    await user.type(field, "Beverages{Enter}")
    await waitFor(() =>
      expect(hooks.update.mock.results[0]!.value.mutateAsync).toHaveBeenCalledWith({
        id: 3,
        body: { name: "Beverages" },
      }),
    )
  })

  it("moves a category under another, never under itself or its own subcategories", async () => {
    const user = userEvent.setup()
    renderPanel()
    await openMenu(user, "Food", "Move under another category…")
    await user.click(await screen.findByRole("combobox", { name: "Parent category of “Food”" }))
    const options = (await screen.findAllByRole("option")).map((option) => option.textContent)
    expect(options).toEqual(["Top level (no parent)", "Tools"])
    await user.click(screen.getByRole("option", { name: "Tools" }))
    await user.click(screen.getByRole("button", { name: "Move" }))
    await waitFor(() =>
      expect(hooks.update.mock.results[0]!.value.mutateAsync).toHaveBeenCalledWith({
        id: 1,
        body: { parent_id: 4 },
      }),
    )
    expect(toast.success).toHaveBeenCalledWith("Moved Food under Tools.")
  })

  it("says what happens to items and subcategories before deleting", async () => {
    const mutate = vi.fn()
    hooks.remove.mockReturnValue({ mutate, isPending: false })
    const user = userEvent.setup()
    renderPanel()
    await openMenu(user, "Food", "Delete")
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByRole("heading", { name: "Delete category “Food”?" })).toBeInTheDocument()
    await waitFor(() =>
      expect(dialog).toHaveTextContent("4 items use this category and will become uncategorised."),
    )
    expect(dialog).toHaveTextContent("Its 2 subcategories will move to the top level.")
    expect(hooks.listItems).toHaveBeenCalledWith({ categoryId: 1, perPage: 1 }, "jwt")
    const confirm = within(dialog).getByRole("button", { name: "Delete category" })
    expect(confirm.className).toContain("bg-destructive")
    await user.click(confirm)
    expect(mutate).toHaveBeenCalledWith(1, expect.anything())

    // 家庭共用的分類：伺服器拒絕時說明原因，而不是只說「再試一次」
    const { onError } = mutate.mock.calls[0]![1] as { onError: (error: unknown) => void }
    onError({ body: { detail: { code: "has_items" } } })
    expect(toast.error).toHaveBeenLastCalledWith(
      "“Food” is shared with your family and still has items or sub-categories. Move them to another category, then delete it.",
    )
    onError({ body: { detail: { code: "owner_or_admin_only" } } })
    expect(toast.error).toHaveBeenLastCalledWith(
      "Only the family group’s owner or an admin can delete a shared top-level category.",
    )
  })

  it("shows an empty account the add field straight away", () => {
    hooks.list.mockReturnValue(query([]))
    renderPanel()
    expect(screen.getByText(/No categories yet. Add the first one/)).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Category name" })).toBeInTheDocument()
  })

  it("shows loading and a retryable error", async () => {
    hooks.list.mockReturnValue(query(undefined, { isLoading: true }))
    const view = renderPanel()
    expect(screen.getByRole("status")).toBeInTheDocument()
    view.unmount()
    const refetch = vi.fn()
    hooks.list.mockReturnValue(query(undefined, { isError: true, error: new Error("offline"), refetch }))
    renderPanel()
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }))
    expect(refetch).toHaveBeenCalled()
  })

  it("explains sharing to a family member: share a top-level category, and who shares by default", () => {
    hooks.groups.mockReturnValue({ data: [family] })
    renderPanel()
    expect(screen.getByText(/Share a top-level category with your family.*shared by default when the family.s owner or an admin adds them/)).toBeInTheDocument()
    expect(screen.getByText(/not merged automatically/)).toBeInTheDocument()
  })

  it("shares a top-level category with the family from its row menu, and takes it back", async () => {
    hooks.groups.mockReturnValue({ data: [family] })
    hooks.list.mockReturnValue(
      query([tree[0], categoryNodeFixture({ ...mine, id: 4, name: "Tools", household_id: "g1" })]),
    )
    const user = userEvent.setup()
    renderPanel()
    expect(screen.getByTestId("shared-mark")).toHaveTextContent("Shared with family")
    await openMenu(user, "Food", "Share with family")
    const update = hooks.update.mock.results[0]!.value.mutateAsync
    await waitFor(() => expect(update).toHaveBeenCalledWith({ id: 1, body: { household_id: "g1" } }))
    await openMenu(user, "Tools", "Stop sharing")
    await waitFor(() => expect(update).toHaveBeenCalledWith({ id: 4, body: { household_id: null } }))
    // 只有最上層能設定共用
    await user.click(screen.getByRole("button", { name: "More actions for Dry goods" }))
    expect(screen.queryByRole("menuitem", { name: "Share with family" })).not.toBeInTheDocument()
  })

  it("says who shared a tree and hides edit controls the server does not allow", async () => {
    hooks.groups.mockReturnValue({ data: [{ ...family, my_role: "viewer" }] })
    hooks.list.mockReturnValue(
      query([
        categoryNodeFixture({ id: 9, name: "Pantry", owner_id: "u2", household_id: "g1", can_edit: false }),
        ...tree,
      ]),
    )
    renderPanel()
    expect(await screen.findByText("Shared by olivia")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "More actions for Pantry" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "More actions for Food" })).toBeInTheDocument()
  })

  it("explains why sharing cannot be taken back while family items are inside", async () => {
    hooks.groups.mockReturnValue({ data: [family] })
    hooks.list.mockReturnValue(query([categoryNodeFixture({ ...mine, id: 4, name: "Tools", household_id: "g1" })]))
    hooks.update.mockReturnValue({
      mutateAsync: vi.fn().mockRejectedValue({ status: 409, body: { detail: { code: "in_use_by_members", items: 3 } } }),
      isPending: false,
    })
    const user = userEvent.setup()
    renderPanel()
    await openMenu(user, "Tools", "Stop sharing")
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Family members still keep 3 items here. Ask them to move those first, then stop sharing.",
      ),
    )
  })

  it("offers sharing when adding a top-level category", async () => {
    hooks.groups.mockReturnValue({ data: [family] })
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole("button", { name: "Add category" }))
    await user.type(screen.getByRole("textbox", { name: "Category name" }), "Medicine")
    // 能編輯的家人預設就是共用，不必勾
    expect(screen.getByRole("checkbox", { name: "Share with family" })).toBeChecked()
    await user.click(screen.getByRole("button", { name: "Add" }))
    await waitFor(() =>
      expect(hooks.create.mock.results[0]!.value.mutateAsync).toHaveBeenCalledWith({
        name: "Medicine",
        parent_id: null,
        household_id: "g1",
      }),
    )
  })

  it("shares a new top-level category by default for the family's owner, and sends an explicit null when unticked", async () => {
    hooks.groups.mockReturnValue({ data: [{ ...family, is_owner: true, my_role: "owner" }] })
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole("button", { name: "Add category" }))
    expect(screen.getByRole("checkbox", { name: "Share with family" })).toBeChecked()
    await user.type(screen.getByRole("textbox", { name: "Category name" }), "Medicine")
    await user.click(screen.getByRole("button", { name: "Add" }))
    const create = hooks.create.mock.results[0]!.value.mutateAsync
    await waitFor(() => expect(create).toHaveBeenCalledWith({ name: "Medicine", parent_id: null, household_id: "g1" }))

    await user.click(screen.getByRole("checkbox", { name: "Share with family" }))
    await user.type(screen.getByRole("textbox", { name: "Category name" }), "Private")
    await user.click(screen.getByRole("button", { name: "Add" }))
    await waitFor(() => expect(create).toHaveBeenCalledWith({ name: "Private", parent_id: null, household_id: null }))
  })

  it("is read-only for a read-only account", () => {
    useAuthStore.setState({ accessToken: "jwt", user: { id: "u1", username: "maya", is_read_only: true } as never })
    renderPanel()
    expect(screen.getByText("Dry goods")).toBeInTheDocument()
    expect(screen.getByText("Your account is read-only, so you can only view this page.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Add category" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /More actions/ })).not.toBeInTheDocument()
  })
})
