import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"

import GroupDetailPage from "./page"

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "g1" }),
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock("@/features/auth/use-auth-options", () => ({
  useAuthOptions: () => ({ providers: [], registration_mode: "invite", invite_required: true }),
}))

vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => "jwt",
}))

// Phase 55：LINE 群組綁定區塊有自己的測試；這裡換成空元件，避免對 API 發出請求。
vi.mock("@/components/collaboration/line-group-binding", () => ({
  LineGroupBinding: () => null,
}))

const hooks = vi.hoisted(() => ({
  group: vi.fn(),
  remove: vi.fn(),
  del: vi.fn(),
  add: vi.fn(),
  updateRole: vi.fn(),
  rename: vi.fn(),
}))

vi.mock("@/lib/hooks/use-groups", () => ({
  useGroup: () => hooks.group(),
  useRemoveGroupMember: () => hooks.remove(),
  useDeleteGroup: () => hooks.del(),
  useAddGroupMember: () => hooks.add(),
  useUpdateMemberRole: () => hooks.updateRole(),
  useUpdateGroup: () => hooks.rename(),
}))

const toastSuccess = vi.hoisted(() => vi.fn())
const toastError = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({
  toast: {
    success: (message: string) => toastSuccess(message),
    error: (message: string) => toastError(message),
  },
}))

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn()
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
})

type Role = "owner" | "admin" | "editor" | "viewer"

function group(myRole: Role, isOwner: boolean) {
  return {
    id: "g1",
    name: "Home",
    owner_id: "owner-1",
    owner_username: "olivia",
    is_owner: isOwner,
    member_count: 4,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    my_role: myRole,
    members: [
      { user_id: "owner-1", username: "olivia", joined_at: "2026-01-01T00:00:00Z", role: "owner" },
      { user_id: "admin-1", username: "alice", joined_at: "2026-01-01T00:00:00Z", role: "admin" },
      { user_id: "editor-1", username: "bob", joined_at: "2026-01-01T00:00:00Z", role: "editor" },
      { user_id: "viewer-1", username: "carol", joined_at: "2026-01-01T00:00:00Z", role: "viewer" },
    ],
  }
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <GroupDetailPage />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

const members = () => within(screen.getByRole("list"))

function signIn(id: string, extra: Record<string, unknown> = {}) {
  useAuthStore.setState({
    accessToken: "jwt",
    user: { id, is_read_only: false, is_admin: false, ...extra } as never,
  })
}

describe("GroupDetailPage role management (Phase 30)", () => {
  beforeEach(() => {
    hooks.remove.mockReturnValue({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })
    hooks.del.mockReturnValue({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })
    hooks.add.mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    hooks.updateRole.mockReturnValue({ mutate: vi.fn(), isPending: false })
    hooks.rename.mockReturnValue({ mutate: vi.fn(), isPending: false })
  })

  it("lets the owner change member roles but never the owner row", () => {
    hooks.group.mockReturnValue({ data: group("owner", true), isLoading: false })
    signIn("owner-1")
    renderPage()

    expect(screen.getByRole("combobox", { name: "Role for alice" })).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: "Role for bob" })).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: "Role for carol" })).toBeInTheDocument()
    expect(screen.queryByRole("combobox", { name: "Role for olivia" })).not.toBeInTheDocument()
    expect(members().getByText("Owner")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Add by username" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Rename" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Delete family group" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Leave family group" })).not.toBeInTheDocument()
  })

  it("lets an admin manage roles without owner-only actions", async () => {
    hooks.group.mockReturnValue({ data: group("admin", false), isLoading: false })
    signIn("admin-1")
    const user = userEvent.setup()
    renderPage()

    expect(screen.getByRole("combobox", { name: "Role for bob" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Add by username" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Delete family group" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Leave family group" })).toBeInTheDocument()
    // 管理員不能移交擁有權，也不會在自己的列看到「移除」
    expect(screen.queryByRole("button", { name: "More actions for alice" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "More actions for bob" }))
    expect(await screen.findByRole("menuitem", { name: "Remove member" })).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Transfer ownership" })).not.toBeInTheDocument()
  })

  it.each([
    ["editor" as const],
    ["viewer" as const],
  ])("shows %s an honest read-only page instead of controls that fail", (myRole) => {
    hooks.group.mockReturnValue({ data: group(myRole, false), isLoading: false })
    signIn("editor-1")
    renderPage()

    expect(screen.queryAllByRole("combobox")).toHaveLength(0)
    expect(members().getByText("Admin")).toBeInTheDocument()
    expect(members().getByText("Editor")).toBeInTheDocument()
    expect(members().getByText("Viewer")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Add by username" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Create invitation link" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Rename" })).not.toBeInTheDocument()
    expect(screen.queryAllByRole("button", { name: /More actions for/ })).toHaveLength(0)
    expect(screen.getByText(/Only the owner and admins can invite or remove members. Ask olivia/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Leave family group" })).toBeInTheDocument()
  })

  it("states the viewer's own role and what every role can do", () => {
    hooks.group.mockReturnValue({ data: group("viewer", false), isLoading: false })
    signIn("viewer-1")
    renderPage()

    expect(screen.getByText(/You are Viewer in this family group/)).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "What each role can do" })).toBeInTheDocument()
    expect(screen.getByText("carol")).toHaveTextContent("(you)")
  })

  it("says who can use the link: anyone for site administrators, existing accounts otherwise", () => {
    hooks.group.mockReturnValue({ data: group("owner", true), isLoading: false })
    signIn("owner-1", { is_admin: true })
    const view = renderPage()
    expect(screen.getByRole("link", { name: "View or revoke invites" })).toHaveAttribute("href", "/settings/invites")
    expect(screen.getByText(/People without an account can use it to create one/)).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: "Role after joining" })).toHaveTextContent("Editor")
    view.unmount()

    signIn("owner-1", { is_admin: false })
    renderPage()
    expect(screen.queryByRole("link", { name: "View or revoke invites" })).not.toBeInTheDocument()
    expect(screen.getByText(/They need an account first/)).toBeInTheDocument()
  })

  it("confirms removing a member by name with a destructive action", async () => {
    const mutate = vi.fn()
    hooks.remove.mockReturnValue({ mutate, isPending: false })
    hooks.group.mockReturnValue({ data: group("owner", true), isLoading: false })
    signIn("owner-1")
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole("button", { name: "More actions for bob" }))
    await user.click(await screen.findByRole("menuitem", { name: "Remove member" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByRole("heading", { name: "Remove bob from “Home”?" })).toBeInTheDocument()
    expect(mutate).not.toHaveBeenCalled()
    const confirm = within(dialog).getByRole("button", { name: "Remove member" })
    expect(confirm.className).toContain("bg-destructive")
    await user.click(confirm)
    expect(mutate).toHaveBeenCalledWith("editor-1", expect.anything())
  })

  it("names the group in the delete confirmation and states what happens to shared items", async () => {
    const mutate = vi.fn()
    hooks.del.mockReturnValue({ mutate, isPending: false })
    hooks.group.mockReturnValue({ data: group("owner", true), isLoading: false })
    signIn("owner-1")
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole("button", { name: "Delete family group" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByRole("heading", { name: "Delete “Home”?" })).toBeInTheDocument()
    expect(within(dialog).getByText(/Shared items become private again and are not deleted/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Delete family group" }))
    expect(mutate).toHaveBeenCalledWith("g1", expect.anything())
  })

  it("renames the group inline", async () => {
    const mutate = vi.fn()
    hooks.rename.mockReturnValue({ mutate, isPending: false })
    hooks.group.mockReturnValue({ data: group("owner", true), isLoading: false })
    signIn("owner-1")
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole("button", { name: "Rename" }))
    const field = screen.getByRole("textbox", { name: "Family group name" })
    await user.clear(field)
    await user.type(field, "Our home{Enter}")
    expect(mutate).toHaveBeenCalledWith({ name: "Our home" }, expect.anything())
  })

  it("changes a member role through PATCH and reports the result", async () => {
    const mutate = vi.fn()
    hooks.updateRole.mockReturnValue({ mutate, isPending: false })
    hooks.group.mockReturnValue({ data: group("owner", true), isLoading: false })
    signIn("owner-1")
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole("combobox", { name: "Role for carol" }))
    await user.click(await screen.findByRole("option", { name: "Admin" }))

    expect(mutate).toHaveBeenCalledTimes(1)
    const [variables, options] = mutate.mock.calls[0] as [
      { userId: string; role: string },
      { onSuccess: () => void; onError: (error: unknown) => void },
    ]
    expect(variables).toEqual({ userId: "viewer-1", role: "admin" })
    options.onSuccess()
    expect(toastSuccess).toHaveBeenCalled()
  })

  it("reports a failed role change", async () => {
    const mutate = vi.fn()
    hooks.updateRole.mockReturnValue({ mutate, isPending: false })
    hooks.group.mockReturnValue({ data: group("owner", true), isLoading: false })
    signIn("owner-1")
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole("combobox", { name: "Role for bob" }))
    await user.click(await screen.findByRole("option", { name: "Viewer" }))

    const options = mutate.mock.calls[0]?.[1] as { onError: (error: unknown) => void } | undefined
    options?.onError(new Error("boom"))
    expect(toastError).toHaveBeenCalledWith("Could not change the role. Try again.")
  })
})
