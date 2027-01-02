import { act } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"

import { PasswordField, SubmitButton, UsernameField } from "./form-fields"

// N-06：程式載入完之前送出，會變成瀏覽器原生的 POST，拿回一張空白表單
it("keeps submit disabled until hydrated and keeps what was typed before that", async () => {
  const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault())
  const form = (
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <form onSubmit={onSubmit}>
        <UsernameField id="username" name="username" label="Username" />
        <PasswordField id="password" name="password" label="Password" />
        <SubmitButton pending={false}>Sign in</SubmitButton>
      </form>
    </NextIntlClientProvider>
  )
  const container = document.createElement("div")
  document.body.append(container)
  container.innerHTML = renderToString(form)
  const submit = container.querySelector<HTMLButtonElement>('button[type="submit"]')!
  const username = container.querySelector<HTMLInputElement>("#username")!
  const password = container.querySelector<HTMLInputElement>("#password")!
  expect(submit).toBeDisabled()

  username.value = "mom"
  password.value = "typed early"
  const root = await act(async () => hydrateRoot(container, form))

  expect(submit).toBeEnabled()
  expect(container.querySelector("#username")).toBe(username)
  expect(username).toHaveValue("mom")
  expect(password).toHaveValue("typed early")
  act(() => submit.click())
  expect(onSubmit).toHaveBeenCalledTimes(1)
  act(() => root.unmount())
  container.remove()
})
