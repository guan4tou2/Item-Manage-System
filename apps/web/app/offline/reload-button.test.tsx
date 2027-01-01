import { act, fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"

import { ReloadButton } from "./reload-button"

const reload = vi.fn()
const fetchMock = vi.fn<typeof fetch>()

function open(path: string) {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { href: `http://localhost${path}`, pathname: path, reload },
  })
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <ReloadButton />
    </NextIntlClientProvider>,
  )
}

async function comeOnline() {
  await act(async () => {
    window.dispatchEvent(new Event("online"))
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe("offline fallback reload", () => {
  const original = window.location

  beforeEach(() => {
    reload.mockReset()
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    sessionStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    Object.defineProperty(window, "location", { configurable: true, value: original })
  })

  it("reloads the page the person was opening when they press the button", () => {
    open("/items/new")
    fireEvent.click(screen.getByRole("button", { name: enMessages.pwa.offline.reload }))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("reloads by itself once the network is back and the server answers", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }))
    open("/items/new")
    await comeOnline()

    expect(fetchMock).toHaveBeenCalledWith("http://localhost/items/new", expect.objectContaining({ method: "HEAD" }))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("keeps waiting while the server still does not answer", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 502 }))
    open("/stocktakes")
    await comeOnline()
    await comeOnline()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(reload).not.toHaveBeenCalled()
  })

  it("stops reloading by itself after three attempts on the same page", async () => {
    sessionStorage.setItem("ims.offlineAutoReload", JSON.stringify({ url: "http://localhost/items/new", count: 3 }))
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }))
    open("/items/new")
    await comeOnline()

    expect(reload).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: enMessages.pwa.offline.reload })).toBeEnabled()
  })

  it("does not loop when /offline itself was opened", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }))
    open("/offline")
    await comeOnline()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })
})
