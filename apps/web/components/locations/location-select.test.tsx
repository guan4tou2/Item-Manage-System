import { render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"
import type { LocationRead } from "@/lib/api/locations"

import { LocationSelect } from "./location-select"
import { locationFixture } from "@/lib/api/fixtures"

const mobile = vi.hoisted(() => ({ value: false }))
vi.mock("@/lib/hooks/use-is-mobile", () => ({ useIsMobile: () => mobile.value }))
const query = vi.hoisted(() => ({ value: { data: [] } as Record<string, unknown> }))
vi.mock("@/lib/hooks/use-locations", () => ({ useLocations: () => query.value }))
vi.mock("@/lib/hooks/use-household-sharing", () => ({
  useHouseholdSharing: () => ({ me: "me", memberName: (id: string) => (id === "dad" ? "dad" : undefined) }),
}))

const nodes: LocationRead[] = [
  locationFixture({ id: 1, name: "1F", kind: "floor" }),
  locationFixture({ id: 2, parent_id: 1, name: "Kitchen", kind: "room", path: "1F / Kitchen" }),
  locationFixture({ id: 3, parent_id: 2, name: "Top shelf", path: "1F / Kitchen / Top shelf" }),
  locationFixture({ id: 4, name: "2F", kind: "floor", sort_order: 1 }),
]

const Provider = ({ children }: { children: React.ReactNode }) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    {children}
  </NextIntlClientProvider>
)

/** 受控包裝（真實使用情境：值由外部持有）。 */
function Controlled({
  initial = null,
  onChange,
  label = "Location",
}: {
  initial?: number | null
  onChange?: (id: number | null) => void
  label?: string
}) {
  const [value, setValue] = useState<number | null>(initial)
  return (
    <LocationSelect
      value={value}
      onChange={(id) => {
        setValue(id)
        onChange?.(id)
      }}
      nodes={nodes}
      label={label}
    />
  )
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn()
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
})

beforeEach(() => {
  mobile.value = false
  query.value = { data: [] }
})

const twoKitchens: LocationRead[] = [
  locationFixture({ id: 10, name: "Kitchen", owner_id: "me" }),
  locationFixture({ id: 11, parent_id: 10, name: "Fridge", path: "Kitchen / Fridge", owner_id: "me" }),
  locationFixture({ id: 20, name: "Kitchen", owner_id: "dad", household_id: "h1" }),
  locationFixture({ id: 21, parent_id: 20, name: "Fridge", path: "Kitchen / Fridge", owner_id: "dad", household_id: "h1" }),
]

describe("LocationSelect（桌機 cascading）", () => {
  it("drills through levels and reports the deepest chosen node", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Controlled onChange={onChange} />, { wrapper: Provider })

    await user.click(screen.getByLabelText("Location 1"))
    await user.click(await screen.findByRole("option", { name: "1F" }))
    expect(onChange).toHaveBeenCalledWith(1)

    // 選了 1F → 出現第二層
    await user.click(screen.getByLabelText("Location 2"))
    await user.click(await screen.findByRole("option", { name: "Kitchen" }))
    expect(onChange).toHaveBeenLastCalledWith(2)

    // 第三層
    await user.click(screen.getByLabelText("Location 3"))
    await user.click(await screen.findByRole("option", { name: "Top shelf" }))
    expect(onChange).toHaveBeenLastCalledWith(3)
  })

  it("restores the cascading levels from an external value and shows the path", () => {
    render(<Controlled initial={3} />, { wrapper: Provider })

    expect(screen.getByLabelText("Location 1")).toBeInTheDocument()
    expect(screen.getByLabelText("Location 2")).toBeInTheDocument()
    expect(screen.getByLabelText("Location 3")).toBeInTheDocument()
    expect(screen.getByTestId("location-select-path")).toHaveTextContent(
      "1F / Kitchen / Top shelf",
    )
  })

  it("shows a drill-down placeholder on deeper levels until chosen", async () => {
    const user = userEvent.setup()
    render(<Controlled />, { wrapper: Provider })

    await user.click(screen.getByLabelText("Location 1"))
    await user.click(await screen.findByRole("option", { name: "1F" }))

    // 第二層出現但尚未選 → 顯示「再往下選…」placeholder（非「(No location)」）
    expect(await screen.findByText("Drill down…")).toBeInTheDocument()
  })

  it("marks the shared top-level location", async () => {
    const user = userEvent.setup()
    render(<LocationSelect value={null} onChange={vi.fn()} nodes={twoKitchens} label="Location" />, { wrapper: Provider })

    await user.click(screen.getByLabelText("Location 1"))
    expect(await screen.findByRole("option", { name: /^Kitchen\s*Shared by dad$/ })).toBeInTheDocument()
    expect(screen.getByRole("option", { name: "Kitchen" })).toBeInTheDocument()
  })

  it("clears the selection through the level-1 option when allowed", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Controlled initial={2} onChange={onChange} />, { wrapper: Provider })

    await user.click(screen.getByLabelText("Location 1"))
    await user.click(await screen.findByRole("option", { name: "(No location)" }))
    expect(onChange).toHaveBeenCalledWith(null)
  })
})

describe("LocationSelect（行動版 bottom sheet）", () => {
  beforeEach(() => {
    mobile.value = true
  })

  it("opens a searchable sheet and fills the value on tap", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Controlled onChange={onChange} />, { wrapper: Provider })

    await user.click(screen.getByRole("button", { name: "Location" }))
    await user.type(screen.getByLabelText("Search locations"), "shelf")
    await user.click(screen.getByRole("button", { name: /1F \/ Kitchen \/ Top shelf/ }))

    expect(onChange).toHaveBeenCalledWith(3)
  })

  it("marks the shared tree on every row and on the trigger, so two trees with the same names differ", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<LocationSelect value={21} onChange={onChange} nodes={twoKitchens} label="Location" />, { wrapper: Provider })

    const trigger = screen.getByRole("button", { name: "Location" })
    expect(trigger).toHaveTextContent("Kitchen / FridgeShared by dad")
    await user.click(trigger)
    expect(screen.getAllByRole("button", { name: /Kitchen \/ Fridge/ })).toHaveLength(2)
    await user.click(screen.getByRole("button", { name: /^Kitchen \/ Fridge\s*Shared by dad$/ }))
    expect(onChange).toHaveBeenCalledWith(21)
  })

  it("says it is loading, not that nothing matches, while locations are still being read", async () => {
    const user = userEvent.setup()
    query.value = { data: undefined, isPending: true, fetchStatus: "fetching" }
    render(<LocationSelect value={null} onChange={vi.fn()} nodes={[]} label="Location" />, { wrapper: Provider })

    await user.click(screen.getByRole("button", { name: "Location" }))
    expect(screen.getByText("Loading…")).toBeInTheDocument()
    expect(screen.queryByText("No matching location.")).not.toBeInTheDocument()
  })

  it("offers a retry when locations could not be read", async () => {
    const user = userEvent.setup()
    const refetch = vi.fn()
    query.value = { data: undefined, isPending: false, isError: true, error: new Error("x"), fetchStatus: "idle", refetch }
    render(<LocationSelect value={null} onChange={vi.fn()} nodes={[]} label="Location" />, { wrapper: Provider })

    await user.click(screen.getByRole("button", { name: "Location" }))
    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(refetch).toHaveBeenCalled()
    expect(screen.queryByText("No matching location.")).not.toBeInTheDocument()
  })

  it("returns focus to the trigger after picking and after Escape", async () => {
    const user = userEvent.setup()
    render(<Controlled />, { wrapper: Provider })
    const trigger = screen.getByRole("button", { name: "Location" })

    await user.click(trigger)
    await user.click(screen.getByRole("button", { name: "2F" }))
    await waitFor(() => expect(trigger).toHaveFocus())

    await user.click(trigger)
    await user.keyboard("{Escape}")
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it("shows the current path on the trigger", () => {
    render(<Controlled initial={2} />, { wrapper: Provider })

    expect(screen.getByRole("button", { name: "Location" })).toHaveTextContent(
      "1F / Kitchen",
    )
  })
})
