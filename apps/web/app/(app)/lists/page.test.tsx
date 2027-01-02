import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "@/lib/auth/auth-store"
import enMessages from "@/messages/en.json"

import ListsPage from "./page"

const lists = vi.hoisted(() => ({ rows: [] as unknown[], replace: vi.fn(), params: new URLSearchParams() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: lists.replace }),
  usePathname: () => "/lists",
  useSearchParams: () => lists.params,
}))

vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => "jwt",
}))

vi.mock("@/lib/hooks/use-lists", () => ({
  useLists: () => ({ data: { items: lists.rows }, isPending: false, isSuccess: true, isError: false }),
  useCreateList: () => ({ isPending: false, isError: false, mutate: vi.fn() }),
}))

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <ListsPage />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
}

describe("ListsPage read-only viewer (Phase 30)", () => {
  afterEach(() => {
    useAuthStore.setState({ accessToken: null, user: null })
  })

  it("hides the new-list entry for viewers", () => {
    useAuthStore.setState({
      accessToken: "jwt",
      user: { id: "viewer-1", is_read_only: true } as never,
    })
    renderPage()

    expect(screen.queryByRole("button", { name: "New list" })).not.toBeInTheDocument()
  })

  it("keeps the new-list entry for writers (zero regression)", () => {
    useAuthStore.setState({
      accessToken: "jwt",
      user: { id: "writer-1", is_read_only: false } as never,
    })
    renderPage()

    expect(screen.getByRole("button", { name: "New list" })).toBeInTheDocument()
    expect(screen.getByText("No lists yet.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Create your first list" })).toBeInTheDocument()
  })
})

describe("ListsPage rows", () => {
  afterEach(() => {
    lists.rows = []
    lists.params = new URLSearchParams()
    lists.replace.mockReset()
    useAuthStore.setState({ accessToken: null, user: null })
  })

  it("lists each list as one row with its type and progress, and keeps the type filter in the address", () => {
    useAuthStore.setState({ accessToken: "jwt", user: { id: "writer-1", is_read_only: false } as never })
    lists.rows = [
      { id: "l1", kind: "travel", title: "Japan trip", start_date: "2027-02-05", end_date: "2027-02-09", budget: null, entry_count: 8, done_count: 3 },
      { id: "l2", kind: "shopping", title: "New year", start_date: null, end_date: null, budget: "3000", entry_count: 2, done_count: 0 },
    ]
    renderPage()

    const trip = screen.getByRole("link", { name: /Japan trip/ })
    expect(trip).toHaveAttribute("href", "/lists/l1")
    expect(trip).toHaveTextContent("Travel")
    expect(trip).toHaveTextContent("3 of 8 done")
    expect(screen.getByRole("link", { name: /New year/ })).toHaveTextContent("Budget NT$3,000")
    expect(screen.queryByRole("button", { name: "Collection" })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Shopping" }))
    expect(lists.replace).toHaveBeenCalledWith("/lists?kind=shopping", { scroll: false })
  })

  it("shows only the chosen type when the address carries it", () => {
    lists.params = new URLSearchParams("kind=travel")
    lists.rows = [
      { id: "l1", kind: "travel", title: "Japan trip", start_date: null, end_date: null, budget: null, entry_count: 8, done_count: 3 },
      { id: "l2", kind: "shopping", title: "New year", start_date: null, end_date: null, budget: null, entry_count: 2, done_count: 0 },
    ]
    renderPage()

    expect(screen.getByRole("link", { name: /Japan trip/ })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /New year/ })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Travel" })).toHaveAttribute("aria-pressed", "true")
  })
})
