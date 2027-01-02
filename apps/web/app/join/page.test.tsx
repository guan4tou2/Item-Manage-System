import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import { useAuthStore } from "@/lib/auth/auth-store"
import { HOUSEHOLD_INVITE_KEY } from "@/lib/auth/household-invite"
import { SIGNUP_INVITE_KEY } from "@/lib/auth/signup-invite"
import enMessages from "@/messages/en.json"

import JoinHouseholdPage from "./page"

const api = vi.hoisted(() => ({ joinGroup: vi.fn(), previewGroupInvitation: vi.fn() }))
vi.mock("@/lib/api/groups", () => api)

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))

const authOptions = vi.hoisted(() => ({ current: { providers: [], registration_mode: "invite", invite_required: true } }))
vi.mock("@/features/auth/use-auth-options", () => ({ useAuthOptions: () => authOptions.current }))

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const TOKEN = "B".repeat(43)
const details = {
  group_id: "g1",
  group_name: "Chen home",
  owner_username: "olivia",
  member_count: 3,
  role: "viewer" as const,
  viewer_hours: 24,
  expires_at: "2027-01-03T04:30:00Z",
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <JoinHouseholdPage />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

function signIn(id = "u1", username = "maya") {
  useAuthStore.setState({ accessToken: "jwt", user: { id, username, is_read_only: false } as never })
}

describe("JoinHouseholdPage", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    window.history.replaceState(null, "", `/join#${TOKEN}`)
    useAuthStore.setState({ accessToken: null, user: null })
    authOptions.current = { providers: [], registration_mode: "invite", invite_required: true }
    api.previewGroupInvitation.mockResolvedValue(details)
  })

  it("tells a signed-in member which family, whose, and which role before joining", async () => {
    signIn()
    api.joinGroup.mockResolvedValue({ id: "g1", name: "Chen home" })
    const user = userEvent.setup()
    renderPage()

    expect(await screen.findByRole("heading", { name: "Join “Chen home”" })).toBeInTheDocument()
    expect(screen.getByText("olivia")).toBeInTheDocument()
    expect(screen.getByText(/3 members now/)).toBeInTheDocument()
    expect(screen.getByText("Viewer")).toBeInTheDocument()
    expect(screen.getByText(/Access lasts 1 day after you join/)).toBeInTheDocument()
    expect(screen.getByText("You are signed in as maya.")).toBeInTheDocument()
    expect(api.previewGroupInvitation).toHaveBeenCalledWith(TOKEN)
    expect(window.location.hash).toBe("")

    await user.click(screen.getByRole("button", { name: "Join family group" }))
    await waitFor(() => expect(api.joinGroup).toHaveBeenCalledWith(TOKEN, "jwt"))
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/collaboration/groups/g1"))
    expect(toast.success).toHaveBeenCalledWith("Joined “Chen home”")
    expect(sessionStorage.getItem(HOUSEHOLD_INVITE_KEY)).toBeNull()
  })

  it("shows the invitation before signing in and explains invite-only sign-up", async () => {
    renderPage()

    expect(await screen.findByRole("heading", { name: "Join “Chen home”" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login")
    expect(screen.queryByRole("link", { name: "Create an account" })).not.toBeInTheDocument()
    expect(screen.getByText(/needs a sign-up invite link/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Join family group" })).not.toBeInTheDocument()
    expect(sessionStorage.getItem(HOUSEHOLD_INVITE_KEY)).toBe(TOKEN)
  })

  it("lets someone without an account use the same link to create one", async () => {
    api.previewGroupInvitation.mockResolvedValue({ ...details, role: "editor", viewer_hours: null, can_sign_up: true })
    renderPage()
    await userEvent.click(await screen.findByRole("button", { name: "Create an account" }))
    expect(router.push).toHaveBeenCalledWith("/signup")
    expect(sessionStorage.getItem(SIGNUP_INVITE_KEY)).toBe(TOKEN)
    // 建立帳號時就會加入，之後不再被帶回邀請頁
    expect(sessionStorage.getItem(HOUSEHOLD_INVITE_KEY)).toBeNull()
    expect(screen.queryByText(/needs a sign-up invite link/)).not.toBeInTheDocument()
  })

  it("offers account creation when the site allows open sign-up", async () => {
    authOptions.current = { providers: [], registration_mode: "open", invite_required: false }
    renderPage()
    expect(await screen.findByRole("link", { name: "Create an account" })).toHaveAttribute("href", "/signup")
  })

  it("explains a used or expired link and forgets it", async () => {
    signIn()
    api.previewGroupInvitation.mockRejectedValue(new ApiError(404, { detail: "invitation unavailable" }))
    renderPage()

    expect(await screen.findByRole("alert")).toHaveTextContent("expired or was already used")
    expect(screen.queryByRole("button", { name: "Join family group" })).not.toBeInTheDocument()
    await waitFor(() => expect(sessionStorage.getItem(HOUSEHOLD_INVITE_KEY)).toBeNull())
  })

  it("still lets people join when the server cannot describe the invitation", async () => {
    signIn()
    api.previewGroupInvitation.mockRejectedValue(new ApiError(405, { detail: "Method Not Allowed" }))
    renderPage()

    expect(await screen.findByText("Accepting adds you to the family group that invited you.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Join family group" })).toBeEnabled()
  })

  it("links an existing member to the group instead of failing", async () => {
    signIn()
    api.joinGroup.mockRejectedValue(new ApiError(409, { detail: "already a member" }))
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole("button", { name: "Join family group" }))
    expect(await screen.findByText("You are already a member of “Chen home”.")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "View family group" })).toHaveAttribute("href", "/collaboration/groups/g1")
  })

  it("says so when opened without an invitation", async () => {
    window.history.replaceState(null, "", "/join")
    signIn()
    renderPage()
    expect(await screen.findByText("Open this page from a family invitation link.")).toBeInTheDocument()
    expect(api.previewGroupInvitation).not.toHaveBeenCalled()
  })

  it("does not show an invitation left behind by another account", async () => {
    signIn("u1", "maya")
    const first = renderPage()
    expect(await screen.findByRole("heading", { name: "Join “Chen home”" })).toBeInTheDocument()
    first.unmount()

    signIn("u2", "noah")
    renderPage()
    expect(await screen.findByText("Open this page from a family invitation link.")).toBeInTheDocument()
  })
})
