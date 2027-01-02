import { afterEach, describe, expect, it, vi } from "vitest"

import { keepPageOffline } from "./page-cache"

function stubServiceWorker(value: unknown) {
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value })
}

describe("keepPageOffline", () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, "serviceWorker")
  })

  it("asks the active service worker to store the page", async () => {
    const postMessage = vi.fn()
    stubServiceWorker({ ready: Promise.resolve({ active: { postMessage } }) })
    await keepPageOffline("/items")
    expect(postMessage).toHaveBeenCalledWith({ type: "CACHE_PAGE", path: "/items" })
  })

  it("does nothing without service worker support or an active worker", async () => {
    await expect(keepPageOffline("/items")).resolves.toBeUndefined()
    stubServiceWorker({ ready: Promise.resolve({ active: null }) })
    await expect(keepPageOffline("/items")).resolves.toBeUndefined()
  })
})
