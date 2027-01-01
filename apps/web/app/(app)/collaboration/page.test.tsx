import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"

import CollaborationPage from "./page"

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => "jwt",
}))

vi.mock("@/lib/hooks/use-groups", () => ({
  useGroups: () => ({ data: [], isLoading: false }),
  useCreateGroup: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const transfers = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock("@/lib/hooks/use-transfers", () => ({
  useTransfers: () => transfers.query(),
}))

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <CollaborationPage />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("CollaborationPage read-only viewer (Phase 30)", () => {
  beforeEach(() => {
    transfers.query.mockReturnValue({ data: [], isLoading: false, isError: false })
  })

  afterEach(() => {
    useAuthStore.setState({ accessToken: null, user: null })
  })

  it("says so when item transfers cannot be loaded, and lets the person retry", () => {
    const refetch = vi.fn()
    transfers.query.mockReturnValue({ data: undefined, isError: true, error: new Error("offline"), refetch, isFetching: false })
    useAuthStore.setState({ accessToken: "jwt", user: { id: "writer-1", is_read_only: false } as never })
    renderPage()

    expect(screen.getByRole("alert")).toHaveTextContent("Could not load item transfers.")
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(refetch).toHaveBeenCalled()
  })

  it("shows no transfers section when there is nothing to show", () => {
    useAuthStore.setState({ accessToken: "jwt", user: { id: "writer-1", is_read_only: false } as never })
    renderPage()
    expect(screen.queryByRole("heading", { name: /transfer/i })).not.toBeInTheDocument()
  })

  it("hides the new-group entry for viewers", () => {
    useAuthStore.setState({
      accessToken: "jwt",
      user: { id: "viewer-1", is_read_only: true } as never,
    })
    renderPage()

    expect(screen.queryByRole("button", { name: "Create family group" })).not.toBeInTheDocument()
  })

  it("keeps the new-group entry for writers (zero regression)", () => {
    useAuthStore.setState({
      accessToken: "jwt",
      user: { id: "writer-1", is_read_only: false } as never,
    })
    renderPage()

    expect(screen.getByRole("button", { name: "Create family group" })).toBeInTheDocument()
  })
})
