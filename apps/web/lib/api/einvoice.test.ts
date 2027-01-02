import { afterEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "./client"
import { importEinvoice, parseEinvoice } from "./einvoice"

const originalFetch = global.fetch

function mockFetch(data: unknown, status = 200) {
  const fetchMock = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { "content-type": "application/json" },
      }),
  )
  global.fetch = fetchMock as unknown as typeof global.fetch
  return fetchMock
}

function requestOf(fetchMock: ReturnType<typeof mockFetch>) {
  const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined
  return {
    url: String(fetchMock.mock.calls[0]?.[0]),
    method: init?.method,
    body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    authorization: new Headers(init?.headers).get("authorization"),
  }
}

describe("einvoice api client", () => {
  afterEach(() => {
    global.fetch = originalFetch
  })

  it("posts the scanned codes for a preview", async () => {
    const fetchMock = mockFetch({ invoice_number: "AB11223344" })

    const result = await parseEinvoice(["left", "**right"], "token")

    expect(result).toEqual({ invoice_number: "AB11223344" })
    expect(requestOf(fetchMock)).toEqual({
      url: "/api/einvoice/parse",
      method: "POST",
      body: { codes: ["left", "**right"] },
      authorization: "Bearer token",
    })
  })

  it("posts the codes and optional store name to import", async () => {
    const fetchMock = mockFetch({ receipt_id: "r1", truncated: false, created: [] }, 201)

    await importEinvoice(["left"], "巷口超市", "token")

    expect(requestOf(fetchMock)).toMatchObject({
      url: "/api/einvoice/import",
      method: "POST",
      body: { codes: ["left"], merchant: "巷口超市" },
    })
  })

  it("surfaces the server error code", async () => {
    mockFetch({ detail: "einvoice_duplicate" }, 409)

    const error = await importEinvoice(["left"], null, "token").catch((reason) => reason)

    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(409)
    expect((error as ApiError).body).toEqual({ detail: "einvoice_duplicate" })
  })
})
