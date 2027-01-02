import { afterEach, describe, expect, it, vi } from "vitest"

import { ApiError, apiFetch, NetworkError, TimeoutError } from "./client"
import {
  errorCodeKey,
  isConnectivityFailure,
  isDeterministicFailure,
  parseApiError,
} from "./errors"

describe("parseApiError", () => {
  it("turns a FastAPI 422 detail array into field issues", () => {
    const parsed = parseApiError(
      new ApiError(422, {
        detail: [
          { type: "value_error", loc: ["body", "email"], msg: "value is not a valid email address", ctx: {} },
          { type: "string_too_short", loc: ["body", "password"], msg: "too short", ctx: { min_length: 8 } },
          { type: "missing", loc: ["body", "items", 0, "quantity"], msg: "Field required" },
        ],
      }),
    )
    expect(parsed.kind).toBe("validation")
    expect(parsed.code).toBeUndefined()
    expect(parsed.issues.map((issue) => issue.field)).toEqual(["email", "password", "items.0.quantity"])
    expect(parsed.issues[1]?.ctx).toEqual({ min_length: 8 })
  })

  it("keeps a string detail as the error code", () => {
    const parsed = parseApiError(new ApiError(409, { detail: "email already registered" }))
    expect(parsed).toMatchObject({ kind: "conflict", status: 409, code: "email already registered", issues: [] })
  })

  it("reads the code from an object detail", () => {
    expect(parseApiError(new ApiError(409, { detail: { code: "has_items", count: 3 } })).code).toBe("has_items")
    expect(parseApiError(new ApiError(409, { detail: { message: "no code" } })).code).toBeUndefined()
  })

  it("classifies status codes", () => {
    expect(parseApiError(new ApiError(401, null)).kind).toBe("unauthorized")
    expect(parseApiError(new ApiError(403, null)).kind).toBe("forbidden")
    expect(parseApiError(new ApiError(404, null)).kind).toBe("notFound")
    expect(parseApiError(new ApiError(413, null)).kind).toBe("tooLarge")
    expect(parseApiError(new ApiError(503, null)).kind).toBe("server")
  })

  it("carries Retry-After for rate limits", () => {
    const parsed = parseApiError(new ApiError(429, { detail: "too many login attempts" }, 42))
    expect(parsed).toMatchObject({ kind: "rateLimited", retryAfterSeconds: 42 })
  })

  it("separates timeout, network and unknown failures", () => {
    expect(parseApiError(new TimeoutError(1000)).kind).toBe("timeout")
    expect(parseApiError(new NetworkError(new Error("boom"))).kind).toBe("network")
    expect(parseApiError(new Error("other")).kind).toBe("unknown")
  })
})

describe("error helpers", () => {
  it("normalises detail strings into catalogue keys", () => {
    expect(errorCodeKey("email already registered")).toBe("email_already_registered")
    expect(errorCodeKey("quantity must be >= 1")).toBe("quantity_must_be_1")
    expect(errorCodeKey("invite_invalid")).toBe("invite_invalid")
  })

  it("treats 4xx as deterministic and network or 5xx as connectivity", () => {
    expect(isDeterministicFailure(new ApiError(404, null))).toBe(true)
    expect(isDeterministicFailure(new ApiError(500, null))).toBe(false)
    expect(isConnectivityFailure(new ApiError(502, null))).toBe(true)
    expect(isConnectivityFailure(new TimeoutError(1))).toBe(true)
    expect(isConnectivityFailure(new ApiError(403, null))).toBe(false)
  })
})

describe("apiFetch timeout", () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    vi.useRealTimers()
  })

  /** 永不回應、但會跟著 signal 中止的 fetch。 */
  function hangingFetch() {
    return vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
        }),
    )
  }

  it("fails a read with TimeoutError when no response arrives in time", async () => {
    vi.useFakeTimers()
    global.fetch = hangingFetch() as unknown as typeof fetch
    const pending = apiFetch("/items", { timeoutMs: 50 })
    const assertion = expect(pending).rejects.toBeInstanceOf(TimeoutError)
    await vi.advanceTimersByTimeAsync(60)
    await assertion
  })

  it("does not time out writes or slow reads by default", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }))
    global.fetch = fetchMock as unknown as typeof fetch
    await apiFetch("/items", { method: "POST", body: "{}" })
    await apiFetch("/exports/assets.pdf")
    await apiFetch("/items")
    const signals = fetchMock.mock.calls.map((call) => (call as unknown as [string, RequestInit])[1].signal)
    expect(signals[0]).toBeUndefined()
    expect(signals[1]).toBeUndefined()
    expect(signals[2]).toBeInstanceOf(AbortSignal)
  })

  it("rethrows a caller abort instead of reporting a network error", async () => {
    global.fetch = hangingFetch() as unknown as typeof fetch
    const controller = new AbortController()
    const pending = apiFetch("/items", { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
  })

  it("reads Retry-After from a throttled response", async () => {
    global.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ detail: "too many attempts" }), {
          status: 429,
          headers: { "retry-after": "30" },
        }),
    ) as unknown as typeof fetch
    await expect(apiFetch("/auth/login", { method: "POST" })).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 30,
    })
  })
})
