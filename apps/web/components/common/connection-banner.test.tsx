import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { useState } from "react"
import { beforeEach, expect, it, vi } from "vitest"

import { ApiError, NetworkError } from "@/lib/api/client"
import messages from "@/messages/zh-TW.json"

import { QueryBlock } from "./block-state"
import { ConnectionBanner } from "./connection-banner"

const api = vi.hoisted(() => ({ read: vi.fn() }))

function Block({ name }: { name: string }) {
  const query = useQuery({ queryKey: [name], queryFn: () => api.read(name) as Promise<string> })
  return (
    <section aria-label={name}>
      <QueryBlock query={query}>{(text) => <p>{text}</p>}</QueryBlock>
    </section>
  )
}

function renderPage(names: string[], banner = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="zh-TW" messages={messages}>
        {banner ? <ConnectionBanner /> : null}
        {names.map((name) => <Block key={name} name={name} />)}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}
const all = { name: messages.state.retryAll }
const one = { name: messages.state.retry }

beforeEach(() => {
  api.read.mockReset()
  api.read.mockRejectedValue(new NetworkError(null))
})

// RO-31：API 停擺時整頁一顆重試，區塊只留一句安靜的說明
it("offers one page-level retry and quiet placeholders during an outage", async () => {
  renderPage(["a", "b", "c"])
  await screen.findByRole("button", all)
  await waitFor(() => expect(screen.queryByRole("button", one)).not.toBeInTheDocument())
  expect(screen.getAllByRole("alert")).toHaveLength(1)
  expect(screen.getAllByText(messages.state.unavailable)).toHaveLength(3)

  let release = () => {}
  api.read.mockImplementation((name: string) => new Promise((resolve) => { release = () => resolve(`data ${name}`) }))
  await userEvent.click(screen.getByRole("button", all))
  // 還在重試：橫幅與焦點都留著
  await waitFor(() => expect(api.read).toHaveBeenCalledTimes(6))
  expect(screen.getByRole("button", all)).toHaveFocus()

  api.read.mockImplementation(async (name: string) => `data ${name}`)
  await act(async () => release())
  expect(await screen.findByText("data c")).toBeInTheDocument()
})

it("disappears once the blocks can be read again", async () => {
  renderPage(["a", "b"])
  const button = await screen.findByRole("button", all)
  api.read.mockImplementation(async (name: string) => `data ${name}`)
  await userEvent.click(button)
  expect(await screen.findByText("data a")).toBeInTheDocument()
  expect(await screen.findByText("data b")).toBeInTheDocument()
  await waitFor(() => expect(screen.queryByRole("button", all)).not.toBeInTheDocument())
})

it("keeps the block's own retry when only one block fails, or there is no page-level retry", async () => {
  const view = renderPage(["a"])
  expect(await screen.findByRole("button", one)).toBeInTheDocument()
  expect(screen.queryByRole("button", all)).not.toBeInTheDocument()
  view.unmount()

  renderPage(["a", "b"], false)
  await waitFor(() => expect(screen.getAllByRole("button", one)).toHaveLength(2))
})

it("does not silence a block whose failure a page retry cannot explain", async () => {
  api.read.mockImplementation(async (name: string) => {
    throw name === "c" ? new ApiError(403, { detail: "forbidden" }) : new NetworkError(null)
  })
  renderPage(["a", "b", "c"])
  await screen.findByRole("button", all)
  await waitFor(() => expect(screen.getAllByText(messages.state.unavailable)).toHaveLength(2))
  expect(screen.getByRole("region", { name: "c" })).toContainElement(screen.getByRole("button", one))
})

it("does not update while another component that adds a query is still rendering", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {})
  api.read.mockImplementation(async (name: string) => `data ${name}`)
  const client = new QueryClient()
  function Late() {
    const [open, setOpen] = useState(false)
    if (open) return <Block name="late" />
    // 同一次更新裡：一個查詢改了狀態（橫幅等著重畫），另一個元件又在繪製時建立查詢
    const both = () => {
      client.getQueryCache().find({ queryKey: ["early"] })!.setState({ status: "error", error: new NetworkError(null) })
      setOpen(true)
    }
    return <button onClick={both}>open</button>
  }
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="zh-TW" messages={messages}>
        <ConnectionBanner />
        <Block name="early" />
        <Late />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
  await screen.findByText("data early")
  await userEvent.click(screen.getByRole("button", { name: "open" }))
  expect(await screen.findByText("data late")).toBeInTheDocument()
  expect(errors).not.toHaveBeenCalled()
  errors.mockRestore()
})
