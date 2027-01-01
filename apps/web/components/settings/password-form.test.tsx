import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import enMessages from "@/messages/en.json"

import { PasswordForm } from "./password-form"

const mocks = vi.hoisted(() => ({
  changeMutateAsync: vi.fn(),
}))

vi.mock("@/lib/hooks/use-profile", () => ({
  useChangePassword: () => ({ mutateAsync: mocks.changeMutateAsync, isPending: false }),
}))

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

const t = enMessages.settings.password

function renderForm() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <PasswordForm />
    </NextIntlClientProvider>,
  )
}

function fill(current: string, next: string, confirm: string) {
  fireEvent.change(screen.getByLabelText(t.current), { target: { value: current } })
  fireEvent.change(screen.getByLabelText(t.new), { target: { value: next } })
  fireEvent.change(screen.getByLabelText(t.confirm), { target: { value: confirm } })
}

describe("PasswordForm", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.changeMutateAsync.mockResolvedValue(undefined)
  })

  it("reports a mismatched confirmation on submit and does not send", async () => {
    renderForm()

    fill("oldpass123", "newpass123", "different1")
    const save = screen.getByRole("button", { name: t.save })
    expect(save).toBeEnabled()
    fireEvent.click(save)

    expect(await screen.findByText(t.mismatch)).toBeInTheDocument()
    expect(screen.getByLabelText(t.confirm)).toHaveAttribute("aria-invalid", "true")
    expect(mocks.changeMutateAsync).not.toHaveBeenCalled()
  })

  it("lets people reveal what they typed and supports password managers", () => {
    renderForm()

    const current = screen.getByLabelText(t.current)
    expect(current).toHaveAttribute("type", "password")
    expect(current).toHaveAttribute("autocomplete", "current-password")
    expect(screen.getByLabelText(t.new)).toHaveAttribute("autocomplete", "new-password")
    fireEvent.click(screen.getAllByRole("button", { name: t.show })[0]!)
    expect(current).toHaveAttribute("type", "text")
  })

  it("submits a valid password change and toasts success", async () => {
    renderForm()

    fill("oldpass123", "newpass123", "newpass123")
    fireEvent.click(screen.getByRole("button", { name: t.save }))

    await waitFor(() => {
      expect(mocks.changeMutateAsync).toHaveBeenCalledWith({
        current_password: "oldpass123",
        new_password: "newpass123",
      })
    })
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith(t.saved, {
      description: t.savedOtherDevices,
    })
  })

  it("shows a wrong current password under that field and keeps the new one", async () => {
    mocks.changeMutateAsync.mockRejectedValue(new ApiError(422, { detail: "current_password incorrect" }))
    renderForm()

    fill("badpass123", "newpass123", "newpass123")
    fireEvent.click(screen.getByRole("button", { name: t.save }))

    const current = screen.getByLabelText(t.current)
    await waitFor(() => expect(current).toHaveAttribute("aria-invalid", "true"))
    expect(current).toHaveAccessibleDescription(enMessages.errors.code.current_password_incorrect)
    expect(screen.getByLabelText(t.new)).toHaveValue("newpass123")
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled()
  })
})
