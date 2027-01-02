import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"

import { InvitesPanel } from "./invites-panel"

const mocks = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), mode: "invite" }))
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }))
vi.mock("@/features/auth/use-auth-options", () => ({
  useAuthOptions: () => ({ providers: [], registration_mode: mocks.mode, invite_required: true }),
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
    mocks.mode = "invite"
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

  /** 手機清單（桌面表格在 jsdom 也會渲染，斷言時指定其中一個）。 */
  const rowsList = async () => (await screen.findAllByRole("list")).at(-1) as HTMLElement

  it("explains open registration only when it applies, and shows the empty list", async () => {
    renderPanel()
    expect(await screen.findByText(t.list.empty)).toBeInTheDocument()
    expect(screen.queryByText(t.modeOpen)).not.toBeInTheDocument()
    // 沒有可管理的群組時不顯示群組欄位
    expect(screen.queryByLabelText(t.create.group)).not.toBeInTheDocument()
  })

  it("says that anyone can sign up when registration is open", async () => {
    mocks.mode = "open"
    renderPanel()
    expect(await screen.findByText(t.modeOpen)).toBeInTheDocument()
  })

  it("creates an invite and shows the link once, with the token in the fragment", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } })
    renderPanel()
    await screen.findByText(t.list.empty)
    fireEvent.change(screen.getByLabelText(t.create.note), { target: { value: "  For Mom  " } })
    fireEvent.change(screen.getByLabelText(t.create.expires), { target: { value: "14" } })
    fireEvent.change(screen.getByLabelText(t.create.maxUses), { target: { value: "3" } })
    fireEvent.click(screen.getByRole("button", { name: t.create.submit }))

    const link = `${window.location.origin}/signup#invite=${TOKEN}`
    expect(await screen.findByLabelText(t.created.title)).toHaveValue(link)
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ note: "For Mom", expires_in_days: 14, max_uses: 3 })

    fireEvent.click(screen.getByRole("button", { name: t.created.copy }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(link))
    expect(mocks.success).toHaveBeenCalledWith(t.created.copied)

    // 清單只有狀態與用量，沒有完整 token
    const row = (await within(await rowsList()).findByText("For Mom")).closest("li") as HTMLElement
    expect(row).toHaveTextContent(t.status.active)
    expect(row).toHaveTextContent("0 of 1 uses")
    expect(row).not.toHaveTextContent(TOKEN)

    fireEvent.click(screen.getByRole("button", { name: t.created.done }))
    expect(screen.queryByLabelText(t.created.title)).not.toBeInTheDocument()
  })

  it("reports an out-of-range value under the field instead of silently changing it", async () => {
    renderPanel()
    await screen.findByText(t.list.empty)
    fireEvent.change(screen.getByLabelText(t.create.expires), { target: { value: "99" } })
    fireEvent.click(screen.getByRole("button", { name: t.create.submit }))

    expect(await screen.findByText(t.create.expiresError)).toBeInTheDocument()
    expect(screen.getByLabelText(t.create.expires)).toHaveAttribute("aria-invalid", "true")
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false)
  })

  it("revokes an active invite after a confirmation that names it", async () => {
    list = [invite()]
    renderPanel()
    fireEvent.click((await within(await rowsList()).findAllByRole("button", { name: t.revoke }))[0]!)
    const dialog = await screen.findByRole("alertdialog", { name: "Revoke the invite “For Mom”?" })
    expect(dialog).toHaveTextContent(t.revokeBody)
    fireEvent.click(within(dialog).getByRole("button", { name: t.confirmRevoke }))

    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith(t.revoked))
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === "DELETE")
    expect(String(call?.[0])).toMatch(/\/admin\/invites\/inv-1$/)
    expect(await within(await rowsList()).findByText(t.status.revoked)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: t.revoke })).not.toBeInTheDocument()
  })

  it("shows the target group and hides revoke for invites that can no longer be used", async () => {
    list = [
      invite({ id: "a", note: null, status: "used_up", use_count: 1, group_name: "Our home", group_role: "viewer" }),
      invite({ id: "b", note: "Old", status: "expired", created_by_username: null }),
    ]
    renderPanel()

    const rows = within(await rowsList())
    expect(await rows.findByText("Code starting tttttt")).toBeInTheDocument()
    expect(rows.getByText("Joins “Our home” (Viewer)")).toBeInTheDocument()
    expect(rows.getByText(t.status.used_up)).toBeInTheDocument()
    expect(rows.getByText(t.status.expired)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: t.revoke })).not.toBeInTheDocument()
    // 桌面表格有相同的資料與欄名
    const table = screen.getByRole("table")
    expect(within(table).getAllByRole("row")).toHaveLength(3)
    expect(within(table).getByRole("columnheader", { name: t.cols.expires })).toBeInTheDocument()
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
    expect(screen.getByRole("button", { name: enMessages.state.retry })).toBeInTheDocument()
  })
})
