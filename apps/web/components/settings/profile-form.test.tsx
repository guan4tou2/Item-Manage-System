import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import enMessages from "@/messages/en.json"

import { ProfileForm } from "./profile-form"

const mocks = vi.hoisted(() => ({
  updateMutateAsync: vi.fn(),
  // 穩定引用：ProfileForm 的 useEffect 依賴 me.data，每次 render 回新物件會重置輸入。
  meData: { id: "u1", email: "member@example.com", username: "member", is_admin: false },
}))

vi.mock("@/lib/hooks/use-profile", () => ({
  useMe: () => ({ isError: false, isFetching: false, data: mocks.meData, refetch: vi.fn() }),
  useUpdateProfile: () => ({ mutateAsync: mocks.updateMutateAsync, isPending: false }),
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
