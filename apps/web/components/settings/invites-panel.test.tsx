import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"

import { InvitesPanel } from "./invites-panel"

const mocks = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }))
vi.mock("@/features/auth/use-auth-options", () => ({
  useAuthOptions: () => ({ providers: [], registration_mode: "invite", invite_required: true }),
}))

const t = enMessages.invites.admin
const TOKEN = "t".repeat(43)

function invite(overrides: Record<string, unknown> = {}) {
  return {
    id: "inv-1",
    token_prefix: "tttttt",
    note: "For Mom",
    status: "active",
    expires_at: "2027-01-08T00:00:00Z",
    max_uses: 1,
    use_count: 0,
    group_id: null,
    group_name: null,
    group_role: null,
    created_by_username: "owner",
    created_at: "2027-01-01T00:00:00Z",
    last_used_at: null,
    revoked_at: null,
    ...overrides,
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <InvitesPanel />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("InvitesPanel", () => {
  const fetchMock = vi.fn<typeof fetch>()
  let list: ReturnType<typeof invite>[]

  beforeEach(() => {
    vi.clearAllMocks()
    list = []
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith("/groups")) return json([])
      if (url.endsWith("/admin/invites") && init?.method === "POST") {
        list = [invite()]
        return json({ ...invite(), token: TOKEN }, 201)
      }
      if (init?.method === "DELETE") {
        list = [invite({ status: "revoked", revoked_at: "2027-01-02T00:00:00Z" })]
        return new Response(null, { status: 204 })
      }
      return json(list)
    })
    vi.stubGlobal("fetch", fetchMock)
    useAuthStore.setState({ accessToken: "access", user: null })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    useAuthStore.getState().clear()
  })

  it("states the registration mode and the empty list", async () => {
    renderPanel()
    expect(screen.getByText(t.modeInvite)).toBeInTheDocument()
    expect(await screen.findByText(t.list.empty)).toBeInTheDocument()
    // 沒有可管理的群組時不顯示群組欄位
    expect(screen.queryByLabelText(t.create.group)).not.toBeInTheDocument()
  })

  it("creates an invite and shows the link once, with the token in the fragment", async () => {
    renderPanel()
    await screen.findByText(t.list.empty)
    fireEvent.change(screen.getByLabelText(t.create.note), { target: { value: "  For Mom  " } })
    fireEvent.change(screen.getByLabelText(t.create.expires), { target: { value: "14" } })
    fireEvent.change(screen.getByLabelText(t.create.maxUses), { target: { value: "3" } })
    fireEvent.click(screen.getByRole("button", { name: t.create.submit }))

    const link = `${window.location.origin}/signup#invite=${TOKEN}`
    expect(await screen.findByText(link)).toBeInTheDocument()
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ note: "For Mom", expires_in_days: 14, max_uses: 3 })

    // 清單只有辨識前綴，沒有完整 token
    const row = (await screen.findByText("For Mom")).closest("li") as HTMLElement
    expect(within(row).getByText("tttttt")).toBeInTheDocument()
    expect(within(row).getByText(t.status.active)).toBeInTheDocument()
    expect(within(row).getByText("0 of 1 uses")).toBeInTheDocument()
    expect(row).not.toHaveTextContent(TOKEN)

    fireEvent.click(screen.getByRole("button", { name: t.created.done }))
    expect(screen.queryByText(link)).not.toBeInTheDocument()
  })

  it("revokes an active invite after confirmation", async () => {
    list = [invite()]
    renderPanel()
    fireEvent.click(await screen.findByRole("button", { name: t.revoke }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent(t.revokeBody)
    fireEvent.click(within(dialog).getByRole("button", { name: t.confirmRevoke }))

    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith(t.revoked))
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === "DELETE")
    expect(String(call?.[0])).toMatch(/\/admin\/invites\/inv-1$/)
    expect(await screen.findByText(t.status.revoked)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: t.revoke })).not.toBeInTheDocument()
  })

  it("shows the target group and hides revoke for invites that can no longer be used", async () => {
    list = [
      invite({ id: "a", note: null, status: "used_up", use_count: 1, group_name: "Our home", group_role: "viewer" }),
      invite({ id: "b", note: "Old", status: "expired", created_by_username: null }),
    ]
    renderPanel()

    expect(await screen.findByText(t.noNote)).toBeInTheDocument()
    expect(screen.getByText("Joins “Our home” (Viewer)")).toBeInTheDocument()
    expect(screen.getByText(t.status.used_up)).toBeInTheDocument()
    expect(screen.getByText(t.status.expired)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: t.revoke })).not.toBeInTheDocument()
  })

  it("keeps the form filled when creation fails", async () => {
    renderPanel()
    await screen.findByText(t.list.empty)
    fetchMock.mockImplementation(async (input, init) =>
      init?.method === "POST" ? json({ detail: "boom" }, 500) : json([]),
    )
    fireEvent.change(screen.getByLabelText(t.create.note), { target: { value: "For Dad" } })
    fireEvent.click(screen.getByRole("button", { name: t.create.submit }))

    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(t.create.failed))
    expect(screen.getByLabelText(t.create.note)).toHaveValue("For Dad")
  })

  it("offers a retry when the list cannot be loaded", async () => {
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith("/groups") ? json([]) : json({ detail: "boom" }, 500),
    )
    renderPanel()
    expect(await screen.findByText(t.list.loadError)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: t.list.retry })).toBeInTheDocument()
  })
})
