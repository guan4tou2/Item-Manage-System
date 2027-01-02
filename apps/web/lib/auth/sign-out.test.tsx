import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "./auth-store"
import { finishPendingSignOut } from "./sign-out"
import { useLogout } from "./use-auth"

const PENDING = "ims.signOutPending"
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
)

describe("signing out", () => {
  const fetchMock = vi.fn<typeof fetch>()
  const unsubscribe = vi.fn(async () => true)

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    vi.stubGlobal("fetch", fetchMock)
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ endpoint: "https://push.example/mine", unsubscribe }) } }) },
    })
    useAuthStore.setState({ accessToken: "jwt", user: null })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(navigator, "serviceWorker")
  })

  it("stops this browser's push and ends the session", async () => {
    fetchMock.mockImplementation(async (_url, init) => init?.method ? new Response(null, { status: 204 }) : Response.json([
      { id: "other", endpoint: "https://push.example/other" }, { id: "mine", endpoint: "https://push.example/mine" },
    ]))
    const { result } = renderHook(() => useLogout(), { wrapper })
    await act(() => result.current.mutateAsync())
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method).map(([url, init]) => [init?.method, String(url)])).toEqual([
      ["DELETE", "/api/channels/web-push/subscriptions/mine"], ["POST", "/api/auth/logout"],
    ])
    expect(useAuthStore.getState().accessToken).toBeNull()
    expect(localStorage.getItem(PENDING)).toBeNull()
  })

  it("signs out on this device even when the server cannot be reached, and finishes later", async () => {
    fetchMock.mockRejectedValue(new TypeError("offline"))
    const { result } = renderHook(() => useLogout(), { wrapper })
    await act(() => result.current.mutateAsync().catch(() => undefined))
    expect(useAuthStore.getState().accessToken).toBeNull()
    expect(localStorage.getItem(PENDING)).toBe("1")

    await finishPendingSignOut()
    expect(localStorage.getItem(PENDING)).toBe("1")

    fetchMock.mockResolvedValue(new Response(null, { status: 204 }))
    await finishPendingSignOut()
    expect(String(fetchMock.mock.lastCall?.[0])).toMatch(/\/auth\/logout$/)
    expect(localStorage.getItem(PENDING)).toBeNull()

    fetchMock.mockClear()
    await finishPendingSignOut()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
