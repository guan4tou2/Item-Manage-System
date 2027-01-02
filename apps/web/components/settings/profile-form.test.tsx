import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import enMessages from "@/messages/en.json"

import { ProfileForm } from "./profile-form"

const mocks = vi.hoisted(() => ({
  updateMutateAsync: vi.fn(),
  hasPassword: true,
  // 穩定引用：ProfileForm 的 useEffect 依賴 me.data，每次 render 回新物件會重置輸入。
  meData: { id: "u1", email: "member@example.com", username: "member", is_admin: false },
}))

vi.mock("@/lib/hooks/use-profile", () => ({
  useMe: () => ({ isError: false, isFetching: false, data: mocks.meData, refetch: vi.fn() }),
  useUpdateProfile: () => ({ mutateAsync: mocks.updateMutateAsync, isPending: false }),
}))

vi.mock("@/lib/hooks/use-login-methods", () => ({
  useLoginMethods: () => ({ data: { has_password: mocks.hasPassword } }),
}))

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

const t = enMessages.settings.profile

function renderForm() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <ProfileForm />
    </NextIntlClientProvider>,
  )
}

describe("ProfileForm", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.hasPassword = true
    mocks.updateMutateAsync.mockResolvedValue({})
  })

  it("prefills the fields from the current profile", () => {
    renderForm()

    expect(screen.getByLabelText(t.email)).toHaveValue("member@example.com")
    expect(screen.getByLabelText(t.username)).toHaveValue("member")
  })

  it("submits edited values and toasts success", async () => {
    renderForm()

    fireEvent.change(screen.getByLabelText(t.username), { target: { value: "newname" } })
    fireEvent.click(screen.getByRole("button", { name: t.save }))

    await waitFor(() => {
      expect(mocks.updateMutateAsync).toHaveBeenCalledWith({
        email: "member@example.com",
        username: "newname",
      })
    })
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith(t.saved)
  })

  it("shows a taken username under the field, keeps the input and focuses it", async () => {
    mocks.updateMutateAsync.mockRejectedValue(new ApiError(409, { detail: "username already taken" }))
    renderForm()

    fireEvent.change(screen.getByLabelText(t.username), { target: { value: "taken" } })
    fireEvent.click(screen.getByRole("button", { name: t.save }))

    const field = screen.getByLabelText(t.username)
    await waitFor(() => expect(field).toHaveAttribute("aria-invalid", "true"))
    expect(field).toHaveAccessibleDescription(
      expect.stringContaining(enMessages.errors.code.username_already_taken),
    )
    expect(field).toHaveValue("taken")
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled()
  })

  it("asks for the current password only when the email changes", async () => {
    renderForm()
    const label = enMessages.settings.password.current
    expect(screen.queryByLabelText(label)).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(t.email), { target: { value: "new@example.com" } })
    fireEvent.click(screen.getByRole("button", { name: t.save }))
    expect(await screen.findByRole("alert")).toHaveTextContent(enMessages.errors.field.missing)
    expect(mocks.updateMutateAsync).not.toHaveBeenCalled()

    mocks.updateMutateAsync.mockRejectedValueOnce(new ApiError(422, { detail: "current_password incorrect" }))
    fireEvent.change(screen.getByLabelText(label), { target: { value: "wrong-guess" } })
    fireEvent.click(screen.getByRole("button", { name: t.save }))
    await waitFor(() => expect(screen.getByLabelText(label)).toHaveAccessibleDescription(
      expect.stringContaining(enMessages.errors.code.current_password_incorrect),
    ))

    fireEvent.change(screen.getByLabelText(label), { target: { value: "right-one" } })
    fireEvent.click(screen.getByRole("button", { name: t.save }))
    await waitFor(() => expect(mocks.updateMutateAsync).toHaveBeenLastCalledWith({
      email: "new@example.com", username: "member", current_password: "right-one",
    }))
  })

  it("does not ask for a password the account does not have", () => {
    mocks.hasPassword = false
    renderForm()
    fireEvent.change(screen.getByLabelText(t.email), { target: { value: "new@example.com" } })
    expect(screen.queryByLabelText(enMessages.settings.password.current)).not.toBeInTheDocument()
  })

  it("validates on submit instead of disabling the button", async () => {
    renderForm()

    fireEvent.change(screen.getByLabelText(t.username), { target: { value: "ab" } })
    fireEvent.click(screen.getByRole("button", { name: t.save }))

    expect(await screen.findByRole("alert")).toHaveTextContent("3")
    expect(mocks.updateMutateAsync).not.toHaveBeenCalled()
  })

  it("puts a server failure next to the submit button", async () => {
    mocks.updateMutateAsync.mockRejectedValue(new ApiError(500, {}))
    renderForm()

    fireEvent.click(screen.getByRole("button", { name: t.save }))

    expect(await screen.findByRole("alert")).toHaveTextContent(t.saveFailed)
  })
})
