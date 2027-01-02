import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"

import ListDetailPage from "./page"

const hooks = vi.hoisted(() => ({
  push: vi.fn(), createEntry: vi.fn(), restoreEntry: vi.fn(), deleteEntry: vi.fn(), deleteList: vi.fn(), reorder: vi.fn(), toggle: vi.fn(),
  undo: vi.fn(),
}))
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "l1" }),
  useRouter: () => ({ push: hooks.push }),
}))
vi.mock("@/components/common/undo-toast", () => ({ showUndoToast: (...args: unknown[]) => hooks.undo(...args) }))

vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => "jwt",
}))

const listDetail = {
  id: "l1",
  kind: "travel",
  title: "Japan trip",
  description: null,
  start_date: null,
  end_date: null,
  budget: null,
  currency: "TWD",
  entry_count: 1,
  done_count: 0,
  created_at: "2026-04-23T00:00:00Z",
  updated_at: "2026-04-23T00:00:00Z",
  entries: [
    {
      id: "e1",
      list_id: "l1",
      position: 0,
      name: "Passport",
      quantity: 2,
      note: null,
      price: null,
      link: null,
      is_done: false,
      created_at: "2026-04-23T00:00:00Z",
      updated_at: "2026-04-23T00:00:00Z",
    },
  ],
}

vi.mock("@/lib/hooks/use-lists", () => ({
  useList: () => ({ data: listDetail, isPending: false, isError: false }),
  useCreateEntry: () => ({ isPending: false, mutate: hooks.createEntry, mutateAsync: hooks.restoreEntry }),
  useToggleEntry: () => ({ mutate: hooks.toggle }),
  useDeleteEntry: () => ({ mutate: hooks.deleteEntry }),
  useDeleteList: () => ({ mutate: hooks.deleteList, isPending: false, isError: false }),
  useReorderEntries: () => ({ mutate: hooks.reorder }),
}))

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <ListDetailPage />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("ListDetailPage read-only viewer (Phase 30)", () => {
  afterEach(() => {
    useAuthStore.setState({ accessToken: null, user: null })
  })

  it("renders entries read-only without any edit entry", () => {
    useAuthStore.setState({
      accessToken: "jwt",
      user: { id: "viewer-1", is_read_only: true } as never,
    })
    renderPage()

    // 資料列仍可見（含完成狀態）
    expect(screen.getByText("Passport")).toBeInTheDocument()
    const checkbox = screen.getByRole("checkbox", { name: "Passport" })
    expect(checkbox).toBeDisabled()
    // 無刪除清單、無新增項目表單、無項目刪除、無拖放把手
    expect(screen.queryAllByRole("button", { name: "Delete list" })).toHaveLength(0)
    expect(screen.queryByRole("button", { name: "Add" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Share" })).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Reorder Passport")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "More actions for Passport" })).not.toBeInTheDocument()
  })

  it("keeps all edit entries for writers (zero regression)", () => {
    useAuthStore.setState({
      accessToken: "jwt",
      user: { id: "writer-1", is_read_only: false } as never,
    })
    renderPage()

    expect(
      screen.getAllByRole("button", { name: "Delete list" }).length,
    ).toBeGreaterThan(0)
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument()
    expect(screen.getByRole("checkbox", { name: "Passport" })).toBeEnabled()
    expect(screen.getByRole("button", { name: "Reorder Passport" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Lists" })).toHaveAttribute("href", "/lists")
  })
})

describe("ListDetailPage editing", () => {
  beforeEach(() => {
    for (const mock of Object.values(hooks)) mock.mockReset()
    useAuthStore.setState({ accessToken: "jwt", user: { id: "writer-1", is_read_only: false } as never })
  })
  afterEach(() => {
    useAuthStore.setState({ accessToken: null, user: null })
  })

  it("ticks an entry from anywhere on its row", () => {
    renderPage()

    fireEvent.click(screen.getByText("Passport"))

    expect(hooks.toggle).toHaveBeenCalledWith("e1", expect.anything())
  })

  it("adds an entry with Enter and keeps the typed name until it is saved", () => {
    renderPage()
    const input = screen.getByLabelText("New entry")

    fireEvent.change(input, { target: { value: " Charger " } })
    fireEvent.submit(input.closest("form")!)

    expect(hooks.createEntry).toHaveBeenCalledWith({ name: "Charger", is_done: false }, expect.anything())
    expect(input).toHaveValue(" Charger ")
  })

  it("deletes an entry without a dialog and can put it back in the same place", async () => {
    hooks.deleteEntry.mockImplementation((_id: string, options: { onSuccess: () => void }) => options.onSuccess())
    hooks.restoreEntry.mockResolvedValue({})
    renderPage()
    const user = userEvent.setup()

    await user.click(screen.getByRole("button", { name: "More actions for Passport" }))
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }))

    expect(hooks.deleteEntry).toHaveBeenCalledWith("e1", expect.anything())
    expect(hooks.undo).toHaveBeenCalledWith("Deleted Passport.", expect.objectContaining({ undoLabel: "Undo" }))
    await hooks.undo.mock.calls[0]?.[1].onUndo()
    expect(hooks.restoreEntry).toHaveBeenCalledWith(expect.objectContaining({ name: "Passport", quantity: 2, position: 0 }))
  })

  it("names the list and uses a destructive button before deleting it", async () => {
    renderPage()

    fireEvent.click(screen.getByRole("button", { name: "Delete list" }))
    const dialog = await screen.findByRole("alertdialog")

    expect(dialog).toHaveTextContent("Delete “Japan trip”?")
    expect(dialog).toHaveTextContent("its 1 entries are deleted permanently")
    expect(hooks.deleteList).not.toHaveBeenCalled()
    const confirm = within(dialog).getByRole("button", { name: "Delete list" })
    expect(confirm.className).toContain("destructive")
    fireEvent.click(confirm)
    expect(hooks.deleteList).toHaveBeenCalledWith("l1", expect.anything())
  })
})
