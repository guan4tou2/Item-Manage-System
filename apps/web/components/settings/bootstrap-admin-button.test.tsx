import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"

import { BootstrapAdminNotice } from "./bootstrap-admin-button"

const mocks = vi.hoisted(() => ({
  me: vi.fn(),
  status: vi.fn(),
  mutateAsync: vi.fn(),
}))

vi.mock("@/lib/hooks/use-profile", () => ({
  useMe: mocks.me,
  useBootstrapAdminStatus: mocks.status,
  useBootstrapAdmin: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
}))

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const t = enMessages.settings.bootstrap

function renderNotice() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <BootstrapAdminNotice />
    </NextIntlClientProvider>,
  )
}

describe("BootstrapAdminNotice", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.mutateAsync.mockResolvedValue({})
    mocks.me.mockReturnValue({ data: { is_admin: false } })
    mocks.status.mockReturnValue({ data: { available: true }, refetch: vi.fn() })
  })

  it("asks for confirmation before promoting when the site has no administrator", async () => {
    renderNotice()

    expect(screen.getByText(t.prompt)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: t.confirm }))
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
    expect(screen.getByRole("alertdialog", { name: t.confirmTitle })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: t.confirm }))

    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(1))
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith(t.success)
  })

  it("renders nothing for admins", () => {
    mocks.me.mockReturnValue({ data: { is_admin: true } })
    const { container } = renderNotice()
    expect(container).toBeEmptyDOMElement()
    expect(mocks.status).toHaveBeenCalledWith(false)
  })

  it("renders nothing when the site already has an administrator or the server cannot say", () => {
    mocks.status.mockReturnValue({ data: { available: false }, refetch: vi.fn() })
    expect(renderNotice().container).toBeEmptyDOMElement()
    mocks.status.mockReturnValue({ data: undefined, isError: true, refetch: vi.fn() })
    expect(renderNotice().container).toBeEmptyDOMElement()
  })

  it("explains the failure when promotion is refused", async () => {
    mocks.mutateAsync.mockRejectedValue(new Error("nope"))
    renderNotice()
    fireEvent.click(screen.getByRole("button", { name: t.confirm }))
    fireEvent.click(screen.getByRole("button", { name: t.confirm }))
    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledTimes(1))
  })
})
