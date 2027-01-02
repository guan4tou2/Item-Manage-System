import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import enMessages from "@/messages/en.json"

import { AdminUsersPanel } from "./admin-users-panel"

const mocks = vi.hoisted(() => ({
  sendTestMutateAsync: vi.fn(),
  setActiveMutateAsync: vi.fn(),
  rows: [
    { id: "u1", username: "admin", email: "admin@example.com", is_active: true, is_admin: true },
    { id: "u2", username: "member", email: "member@example.com", is_active: true, is_admin: false },
  ],
}))

vi.mock("@/lib/hooks/use-admin", () => ({
  useAdminUsers: () => ({ data: mocks.rows, isError: false, isFetching: false, refetch: vi.fn() }),
  useSetUserActive: () => ({ mutateAsync: mocks.setActiveMutateAsync, isPending: false }),
  useSendTestNotification: () => ({ mutateAsync: mocks.sendTestMutateAsync, isPending: false }),
}))

vi.mock("@/lib/auth/auth-store", () => ({
  useAuthStore: (selector: (state: { user: { id: string } }) => unknown) =>
    selector({ user: { id: "u1" } }),
}))

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

const t = enMessages.settings.admin

function renderPanel() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <AdminUsersPanel />
    </NextIntlClientProvider>,
  )
}

describe("AdminUsersPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.setActiveMutateAsync.mockResolvedValue(undefined)
    mocks.sendTestMutateAsync.mockResolvedValue(undefined)
  })

  const table = () => within(screen.getByRole("table"))

  it("lists members in a table and offers no way to deactivate yourself", () => {
    renderPanel()

    expect(table().getAllByRole("row")).toHaveLength(3)
    expect(table().getByRole("rowheader", { name: /^admin/ })).toHaveTextContent("(you)")
    expect(table().getAllByRole("button", { name: t.actions.deactivate })).toHaveLength(1)
    expect(screen.getByRole("link", { name: t.invite })).toHaveAttribute("href", "/settings/invites")
  })

  it("deactivates another member at once and offers undo instead of a confirmation", async () => {
    renderPanel()

    fireEvent.click(table().getByRole("button", { name: t.actions.deactivate }))

    await waitFor(() =>
      expect(mocks.setActiveMutateAsync).toHaveBeenCalledWith({ userId: "u2", isActive: false }),
    )
    const [message, options] = vi.mocked(toast).mock.calls[0] as unknown as [
      string,
      { action: { label: string; onClick: () => void } },
    ]
    expect(message).toBe("member deactivated")
    expect(options.action.label).toBe(enMessages.state.undo)
    options.action.onClick()
    await waitFor(() =>
      expect(mocks.setActiveMutateAsync).toHaveBeenLastCalledWith({ userId: "u2", isActive: true }),
    )
  })

  it("explains why the last administrator cannot be deactivated", async () => {
    mocks.setActiveMutateAsync.mockRejectedValue(new ApiError(400, { detail: "cannot deactivate last admin" }))
    renderPanel()

    fireEvent.click(table().getByRole("button", { name: t.actions.deactivate }))

    await waitFor(() =>
      expect(vi.mocked(toast.error)).toHaveBeenCalledWith(enMessages.errors.code.cannot_deactivate_last_admin),
    )
  })

  it("sends a test notification and names who received it", async () => {
    renderPanel()

    fireEvent.click(table().getAllByRole("button", { name: t.actions.sendTest })[1]!)

    await waitFor(() => expect(mocks.sendTestMutateAsync).toHaveBeenCalledWith("u2"))
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith("Test notification sent to member")
  })
})
