import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { StrictMode, type ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import messages from "@/messages/en.json"

import { ForgotPasswordForm, ResetPasswordForm } from "./password-recovery-form"

const t = messages.passwordRecovery

function renderForm(form: ReactNode) {
  return render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider locale="en" messages={messages}>{form}</NextIntlClientProvider>
      </QueryClientProvider>
    </StrictMode>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, "", "/")
  useAuthStore.getState().clear()
})

it("keeps the entered address while unavailable and shows the same confirmation on acceptance", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 202 }))
  vi.stubGlobal("fetch", fetch)
  renderForm(<ForgotPasswordForm />)

  const email = screen.getByLabelText(t.email)
  fireEvent.change(email, { target: { value: "family@example.com" } })
  fireEvent.click(screen.getByRole("button", { name: t.send }))
  expect(await screen.findByRole("alert")).toHaveTextContent(t.unavailable)
  expect(email).toHaveValue("family@example.com")

  fireEvent.click(screen.getByRole("button", { name: t.send }))
  expect(await screen.findByRole("status")).toHaveTextContent(t.requested)
  expect(fetch).toHaveBeenLastCalledWith(expect.stringMatching(/\/auth\/forgot-password$/), expect.objectContaining({
    method: "POST", body: JSON.stringify({ email: "family@example.com" }),
  }))
})

it("removes the email fragment and submits only after passwords match", async () => {
  const token = "t".repeat(43)
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal("fetch", fetch)
  window.history.replaceState(null, "", `/reset-password#token=${token}`)
  renderForm(<ResetPasswordForm />)
  await waitFor(() => expect(window.location.hash).toBe(""))

  fireEvent.change(screen.getByLabelText(t.password, { exact: true }), { target: { value: "my-new-password" } })
  const confirmation = screen.getByLabelText(t.confirm)
  fireEvent.change(confirmation, { target: { value: "different-password" } })
  fireEvent.click(screen.getByRole("button", { name: t.save }))
  expect(confirmation).toHaveAttribute("aria-invalid", "true")
  expect(confirmation).toHaveAccessibleDescription(t.mismatch)
  expect(confirmation).toHaveFocus()
  expect(fetch).not.toHaveBeenCalled()

  fireEvent.change(confirmation, { target: { value: "my-new-password" } })
  fireEvent.click(screen.getByRole("button", { name: t.save }))
  expect(await screen.findByRole("status")).toHaveTextContent(t.resetSuccess)
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/auth\/reset-password$/), expect.objectContaining({
    method: "POST", body: JSON.stringify({ token, password: "my-new-password" }),
  }))
})

it("offers a fresh link when the server rejects the token", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 400 })))
  window.history.replaceState(null, "", `/reset-password#token=${"t".repeat(43)}`)
  renderForm(<ResetPasswordForm />)

  const password = "my-new-password"
  fireEvent.change(screen.getByLabelText(t.password, { exact: true }), { target: { value: password } })
  fireEvent.change(screen.getByLabelText(t.confirm), { target: { value: password } })
  fireEvent.click(screen.getByRole("button", { name: t.save }))
  expect(await screen.findByRole("alert")).toHaveTextContent(t.invalidLink)
  expect(screen.getByRole("link", { name: t.requestAgain })).toHaveAttribute("href", "/forgot-password")
})

it("states the password rule up front and rejects a short password without calling the server", async () => {
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  window.history.replaceState(null, "", `/reset-password#token=${"t".repeat(43)}`)
  renderForm(<ResetPasswordForm />)
  await waitFor(() => expect(window.location.hash).toBe(""))

  const password = screen.getByLabelText(t.password, { exact: true })
  expect(password).toHaveAccessibleDescription(t.passwordHint)
  expect(password).toHaveAttribute("autocomplete", "new-password")
  fireEvent.change(password, { target: { value: "short" } })
  fireEvent.change(screen.getByLabelText(t.confirm), { target: { value: "short" } })
  fireEvent.click(screen.getByRole("button", { name: t.save }))
  expect(password).toHaveAttribute("aria-invalid", "true")
  expect(fetch).not.toHaveBeenCalled()
})

it("checks the email address in the page and gives the same answer whether or not an account exists", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 202 }))
  vi.stubGlobal("fetch", fetch)
  renderForm(<ForgotPasswordForm />)
  const email = screen.getByLabelText(t.email)
  fireEvent.change(email, { target: { value: "nope" } })
  fireEvent.click(screen.getByRole("button", { name: t.send }))
  expect(email).toHaveAttribute("aria-invalid", "true")
  expect(fetch).not.toHaveBeenCalled()

  fireEvent.change(email, { target: { value: "nobody@example.com" } })
  fireEvent.click(screen.getByRole("button", { name: t.send }))
  expect(await screen.findByRole("status")).toHaveTextContent(t.requested)
})
