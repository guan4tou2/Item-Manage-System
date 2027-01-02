import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { locationFixture } from "@/lib/api/fixtures"
import enMessages from "@/messages/en.json"

import { ItemForm, type ItemFormValues } from "./item-form"

vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => null }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock("@/lib/hooks/use-locations", () => ({ useLocations: () => ({ data: [] }) }))
vi.mock("@/components/ai/use-ai-status", () => ({ useAiStatus: () => ({ enabled: false }) }))
vi.mock("@/lib/hooks/use-barcode-lookup", () => ({ useBarcodeLookup: () => ({ data: undefined }) }))
const state = vi.hoisted(() => ({ preference: null as string | null, groups: [] as unknown[] }))
vi.mock("@/lib/preferences/use-preferences", () => ({
  usePreferences: () => ({ data: { currency: "TWD", default_household_id: state.preference } }),
  useUpdatePreferences: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock("@/lib/hooks/use-groups", () => ({
  useGroups: () => ({ data: state.groups }),
}))
const HOME = { id: "h1", name: "Our home", my_role: "editor" }
const GROUPS = [
  HOME,
  { id: "h2", name: "Grandma", my_role: "viewer" },
  { id: "h3", name: "Cabin", my_role: "editor" },
]

const values: ItemFormValues = {
  name: "Milk", description: "", category_id: null, location_id: null, quantity: 1, notes: "",
  image_id: null, tag_names: [], custom_values: {},
}
const locations = [
  locationFixture({ id: 1, name: "Kitchen", owner_id: "dad", household_id: "h1" }),
  locationFixture({ id: 2, parent_id: 1, name: "Fridge", path: "Kitchen / Fridge", owner_id: "dad", household_id: "h1" }),
  locationFixture({ id: 3, name: "My drawer" }),
  locationFixture({ id: 4, name: "Grandma's shelf", household_id: "h2" }),
]

function renderForm(overrides: Partial<ItemFormValues> = {}, showSharing = true) {
  const onSubmit = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <ItemForm
          defaultValues={{ ...values, ...overrides }}
          onSubmit={onSubmit}
          onCancel={() => undefined}
          submitting={false}
          categories={[]}
          locations={locations}
          tagSuggestions={[]}
          showSharing={showSharing}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
  return onSubmit
}
const scope = () => screen.getByLabelText("Sharing") as HTMLSelectElement
const reason = "This location is shared with “Our home”, so the item is shared there by default."

describe("default sharing of a new item (N-04)", () => {
  beforeEach(() => {
    state.preference = null
    state.groups = GROUPS
  })
  const openSharing = () => fireEvent.click(screen.getByRole("button", { name: "Sharing" }))
  const note = () => screen.getByTestId("item-audience")

  it("follows the chosen location, says so next to Save, and saves in one step", async () => {
    const onSubmit = renderForm({ location_id: 2 })
    expect(note()).toHaveTextContent("“Our home” can see this")
    fireEvent.click(screen.getByRole("button", { name: "Change" }))
    expect(scope()).toHaveValue("h1")
    expect(scope()).toHaveAccessibleDescription(reason)

    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ household_id: "h1" })
    // 沒有自己選過：下一件繼續跟著位置
    expect(onSubmit.mock.calls[0]![2]).toBeUndefined()
  })

  it("lets the only household see an item without a place", () => {
    state.groups = [HOME]
    renderForm()
    expect(note()).toHaveTextContent("No location yet, so “Our home” can see this")
  })

  it("says nothing when there is no household to share with", () => {
    state.groups = []
    renderForm()
    expect(screen.queryByTestId("item-audience")).not.toBeInTheDocument()
  })

  it("never overrides a choice the user made", async () => {
    const onSubmit = renderForm({ location_id: 2 })
    openSharing()
    fireEvent.change(scope(), { target: { value: "private" } })
    expect(scope()).toHaveValue("private")
    expect(screen.queryByText(reason)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ location_id: 2, household_id: null })
    expect(onSubmit.mock.calls[0]![2]).toBeNull()
  })

  it("keeps an earlier choice, private or another household", () => {
    renderForm({ location_id: 2, household_id: "h3" })
    openSharing()
    expect(scope()).toHaveValue("h3")
    expect(screen.queryByText(reason)).not.toBeInTheDocument()
  })

  it("stays private for a private location", () => {
    state.preference = "h3"
    renderForm({ location_id: 3 })
    expect(note()).toHaveTextContent("Only you can see this")
    openSharing()
    expect(scope()).toHaveValue("private")
  })

  it("uses the saved default between several households only when there is no place", () => {
    renderForm()
    expect(note()).toHaveTextContent("Only you can see this")
    state.preference = "h3"
    cleanup()
    renderForm()
    openSharing()
    expect(scope()).toHaveValue("h3")
    expect(screen.queryByText(/shared there by default/)).not.toBeInTheDocument()
  })

  it("does not pick a household where the user can only view", () => {
    renderForm({ location_id: 4 })
    fireEvent.click(screen.getByRole("button", { name: "Sharing" }))
    expect(scope()).toHaveValue("private")
  })

  it("leaves sharing alone when editing", async () => {
    const onSubmit = renderForm({ location_id: 2 }, false)
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0]![0].household_id).toBeUndefined()
  })
})
