import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, it, expect, vi } from "vitest"
import { toast } from "sonner"

import enMessages from "@/messages/en.json"

import { ApiError } from "@/lib/api/client"
import { categoryNodeFixture } from "@/lib/api/fixtures"

import { ItemForm, itemFormSchema, type ItemFormValues } from "./item-form"

vi.mock("@/lib/auth/use-auth", () => ({
  useAccessToken: () => null,
}))

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

vi.mock("@/lib/hooks/use-locations", () => ({
  useLocations: () => ({ data: [], isLoading: false }),
}))

vi.mock("@/lib/preferences/use-preferences", () => ({
  usePreferences: () => ({
    data: { theme: "system", language: "zh-TW", currency: "TWD" },
  }),
  useUpdatePreferences: () => ({ mutateAsync: vi.fn() }),
}))

const aiStatus = vi.hoisted(() => ({ enabled: true as boolean | undefined }))
vi.mock("@/components/ai/use-ai-status", () => ({
  useAiStatus: () => ({ enabled: aiStatus.enabled, isPending: false }),
}))

const aiMocks = vi.hoisted(() => ({ suggest: vi.fn() }))
vi.mock("@/lib/api/ai", () => ({ suggestFromImage: aiMocks.suggest }))

vi.mock("@/lib/hooks/use-groups", () => ({
  useGroups: () => ({ data: [] }),
}))

const lookupMocks = vi.hoisted(() => ({ use: vi.fn() }))
vi.mock("@/lib/hooks/use-barcode-lookup", () => ({
  useBarcodeLookup: (code: string | null) => lookupMocks.use(code),
}))

/** 次要欄位預設收合；測試裡先全部展開。 */
function openAll() {
  for (const toggle of screen.queryAllByRole("button", { expanded: false })) fireEvent.click(toggle)
}

function idleLookup() {
  return { data: undefined, isFetching: false, isError: false, refetch: vi.fn() }
}

beforeEach(() => {
  aiStatus.enabled = true
  sessionStorage.clear()
  localStorage.clear()
  lookupMocks.use.mockReset()
  lookupMocks.use.mockReturnValue(idleLookup())
})

describe("itemFormSchema", () => {
  const ok = {
    name: "thing", description: "", category_id: null, location_id: null,
    quantity: 1, notes: "", tag_names: [], custom_values: {},
  }

  it("accepts a valid minimal record", () => {
    expect(itemFormSchema.safeParse(ok).success).toBe(true)
  })

  it("rejects empty name", () => {
    const r = itemFormSchema.safeParse({ ...ok, name: "" })
    expect(r.success).toBe(false)
  })

  it("rejects negative quantity", () => {
    const r = itemFormSchema.safeParse({ ...ok, quantity: -1 })
    expect(r.success).toBe(false)
  })

  it("rejects non-integer quantity", () => {
    const r = itemFormSchema.safeParse({ ...ok, quantity: 1.5 })
    expect(r.success).toBe(false)
  })

  it("rejects name over 200 chars with nameMax message", () => {
    const r = itemFormSchema.safeParse({ ...ok, name: "a".repeat(201) })
    expect(r.success).toBe(false)
    if (!r.success) expect(r.error.issues[0]?.message).toBe("nameMax")
  })

  it("accepts a barcode and rejects one over 32 chars", () => {
    expect(itemFormSchema.safeParse({ ...ok, barcode: "4710085200016" }).success).toBe(true)
    const r = itemFormSchema.safeParse({ ...ok, barcode: "9".repeat(33) })
    expect(r.success).toBe(false)
    if (!r.success) expect(r.error.issues[0]?.message).toBe("barcodeMax")
  })

  it("reports nameRequired for empty name", () => {
    const r = itemFormSchema.safeParse({ ...ok, name: "" })
    if (!r.success) expect(r.error.issues[0]?.message).toBe("nameRequired")
  })

  it("reports quantityMin for negative", () => {
    const r = itemFormSchema.safeParse({ ...ok, quantity: -1 })
    if (!r.success) expect(r.error.issues[0]?.message).toBe("quantityMin")
  })

  it("reports quantityInteger for non-integer", () => {
    const r = itemFormSchema.safeParse({ ...ok, quantity: 1.5 })
    if (!r.success) expect(r.error.issues[0]?.message).toBe("quantityInteger")
  })

  it("accepts numeric string for quantity via coercion", () => {
    const r = itemFormSchema.safeParse({ ...ok, quantity: "5" as unknown as number })
    expect(r.success).toBe(true)
  })

  it("accepts custom field values", () => {
    const r = itemFormSchema.safeParse({
      ...ok,
      custom_values: {
        "1": "SN-123",
        "2": 12,
        "3": true,
      },
    })
    expect(r.success).toBe(true)
  })
})

function renderItemForm(
  defaultValues: ItemFormValues,
  onSubmit = vi.fn(),
  itemTemplates = [] as Array<{
    id: number
    name: string
    payload: Record<string, unknown>
    created_at: string
  }>,
  batchOptions: {
    trackBatches?: boolean
    trackBatchesLocked?: boolean
    onTrackBatchesChange?: (value: boolean) => void
  } = {},
) {
  const view = {
    onSubmit,
    ...render(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <ItemForm
          defaultValues={defaultValues}
          onSubmit={onSubmit}
          onCancel={() => undefined}
          submitting={false}
          categories={[]}
          locations={[]}
          tagSuggestions={[]}
          itemTemplates={itemTemplates}
          trackBatches={batchOptions.trackBatches}
          trackBatchesLocked={batchOptions.trackBatchesLocked}
          onTrackBatchesChange={batchOptions.onTrackBatchesChange}
          customFields={[
            { id: 1, name: "Serial number", field_type: "text", created_at: "2026-06-19T00:00:00Z" },
            { id: 2, name: "Capacity", field_type: "number", created_at: "2026-06-19T00:00:00Z" },
            { id: 3, name: "Purchase date", field_type: "date", created_at: "2026-06-19T00:00:00Z" },
            { id: 4, name: "Fragile", field_type: "bool", created_at: "2026-06-19T00:00:00Z" },
          ]}
        />
      </NextIntlClientProvider>,
    ),
  }
  openAll()
  return view
}

describe("ItemForm custom fields", () => {
  const defaults: ItemFormValues = {
    name: "thing",
    description: "",
    category_id: null,
    location_id: null,
    quantity: 1,
    notes: "",
    image_id: null,
    tag_names: [],
    custom_values: {},
  }

  it("renders configured custom fields", () => {
    renderItemForm(defaults)

    expect(screen.getByText("Custom fields")).toBeInTheDocument()
    expect(screen.getByLabelText("Serial number")).toBeInTheDocument()
    expect(screen.getByLabelText("Capacity")).toBeInTheDocument()
    expect(screen.getByLabelText("Purchase date")).toBeInTheDocument()
    expect(screen.getByRole("checkbox", { name: "Fragile" })).toBeInTheDocument()
  })

  it("submits typed custom values", async () => {
    const { onSubmit } = renderItemForm(defaults)

    fireEvent.change(screen.getByLabelText("Serial number"), {
      target: { value: "SN-123" },
    })
    fireEvent.change(screen.getByLabelText("Capacity"), {
      target: { value: "12" },
    })
    fireEvent.change(screen.getByLabelText("Purchase date"), {
      target: { value: "2026-06-19" },
    })
    fireEvent.click(screen.getByRole("checkbox", { name: "Fragile" }))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          custom_values: {
            "1": "SN-123",
            "2": 12,
            "3": "2026-06-19",
            "4": true,
          },
        }),
        expect.anything(),
      )
    })
  })
})

describe("ItemForm templates", () => {
  const defaults: ItemFormValues = {
    name: "",
    description: "",
    category_id: null,
    location_id: null,
    quantity: 1,
    notes: "",
    image_id: null,
    tag_names: [],
    custom_values: {},
  }

  it("applies template payloads to the editable fields", async () => {
    const { onSubmit } = renderItemForm(defaults, vi.fn(), [
      {
        id: 10,
        name: "Restock pack",
        payload: {
          name: "AA battery",
          quantity: 12,
          notes: "Top shelf",
          custom_values: { "1": "SN-TEMPLATE" },
        },
        created_at: "2026-06-19T00:00:00Z",
      },
    ])

    fireEvent.click(screen.getByRole("button", { name: "Restock pack" }))

    expect(screen.getByLabelText("Name")).toHaveValue("AA battery")
    expect(screen.getByLabelText("Quantity")).toHaveValue("12")
    expect(screen.getByLabelText("Notes")).toHaveValue("Top shelf")
    expect(screen.getByLabelText("Serial number")).toHaveValue("SN-TEMPLATE")

    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "AA battery",
          quantity: 12,
          notes: "Top shelf",
          custom_values: expect.objectContaining({
            "1": "SN-TEMPLATE",
          }),
        }),
        expect.anything(),
      )
    })
  })

  it("shows applied template status and clears only unchanged template values", async () => {
    renderItemForm(
      { ...defaults, description: "Keep this description" },
      vi.fn(),
      [
        {
          id: 10,
          name: "Restock pack",
          payload: {
            name: "AA battery",
            quantity: 12,
            notes: "Top shelf",
            custom_values: { "1": "SN-TEMPLATE" },
          },
          created_at: "2026-06-19T00:00:00Z",
        },
      ],
    )

    expect(screen.queryByRole("button", { name: "Clear template values" })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Restock pack" }))

    expect(screen.getByRole("status")).toHaveTextContent("4 fields applied: Name, Quantity, Notes, Serial number")
    expect(screen.getByRole("button", { name: "Restock pack" })).toHaveAttribute("aria-pressed", "true")

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Manual override" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Clear template values" }))

    expect(screen.getByLabelText("Name")).toHaveValue("Manual override")
    expect(screen.getByLabelText("Description")).toHaveValue("Keep this description")
    expect(screen.getByLabelText("Quantity")).toHaveValue("1")
    expect(screen.getByLabelText("Notes")).toHaveValue("")
    expect(screen.getByLabelText("Serial number")).toHaveValue("")
  })

  it("keeps focus inside the template controls after apply and clear", async () => {
    renderItemForm(defaults, vi.fn(), [
      {
        id: 10,
        name: "Restock pack with a very long name that should truncate",
        payload: { name: "AA battery" },
        created_at: "2026-06-19T00:00:00Z",
      },
    ])

    const templateButton = screen.getByRole("button", {
      name: "Restock pack with a very long name that should truncate",
    })
    templateButton.focus()
    fireEvent.click(templateButton)

    expect(templateButton).toHaveFocus()

    fireEvent.click(screen.getByRole("button", { name: "Clear template values" }))

    await waitFor(() => {
      expect(templateButton).toHaveFocus()
    })
  })
})

describe("ItemForm batch tracking", () => {
  const defaults: ItemFormValues = {
    name: "thing",
    description: "",
    category_id: null,
    location_id: null,
    quantity: 1,
    notes: "",
    image_id: null,
    tag_names: [],
    custom_values: {},
  }

  it("shows the quantity input while tracking is off", () => {
    renderItemForm(defaults)

    expect(screen.getByLabelText("Quantity")).toBeInTheDocument()
    expect(screen.getByLabelText("Track batches")).not.toBeChecked()
  })

  it("keeps quantity editable for a new tracked item (it becomes the first batch)", () => {
    renderItemForm(defaults, vi.fn(), [], { trackBatches: true })

    expect(screen.getByLabelText("Quantity")).toHaveValue("1")
    expect(screen.getByLabelText("Track batches")).toBeChecked()
  })

  it("shows quantity as read-only once batches own it", () => {
    renderItemForm(defaults, vi.fn(), [], { trackBatches: true, trackBatchesLocked: true })

    expect(screen.queryByLabelText("Quantity")).not.toBeInTheDocument()
    expect(screen.getByText("1 (set by batches)")).toBeInTheDocument()
  })

  it("locks the switch and points to the item page once tracking is on", () => {
    renderItemForm(defaults, vi.fn(), [], {
      trackBatches: true,
      trackBatchesLocked: true,
    })

    expect(screen.getByLabelText("Track batches")).toBeDisabled()
    expect(
      screen.getByText(
        "Batch tracking is on; disable it from the batch section on the item page.",
      ),
    ).toBeInTheDocument()
  })

  it("reports switch changes to the parent", () => {
    const onChange = vi.fn()
    renderItemForm(defaults, vi.fn(), [], { onTrackBatchesChange: onChange })

    fireEvent.click(screen.getByLabelText("Track batches"))

    expect(onChange).toHaveBeenCalledWith(true)
  })
})

describe("ItemForm barcode", () => {
  const defaults: ItemFormValues = {
    name: "",
    description: "",
    barcode: "",
    category_id: null,
    location_id: null,
    quantity: 1,
    notes: "",
    image_id: null,
    tag_names: [],
    custom_values: {},
  }

  function renderBarcodeForm(
    overrides: Partial<ItemFormValues> = {},
    barcodePrefill: string | null = null,
  ) {
    const onSubmit = vi.fn()
    render(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <ItemForm
          defaultValues={{ ...defaults, ...overrides }}
          onSubmit={onSubmit}
          onCancel={() => undefined}
          submitting={false}
          categories={[]}
          locations={[]}
          tagSuggestions={[]}
          barcodePrefill={barcodePrefill}
        />
      </NextIntlClientProvider>,
    )
    openAll()
    return { onSubmit }
  }

  const externalHit = {
    code: "4710085200016",
    local_matches: [],
    external: {
      source: "openfoodfacts",
      name: "Fresh milk",
      description: "Brand, Dairy, 936ml",
      image_url: null,
      suggested_category_id: 7,
    },
    external_status: "ok",
    cached: false,
  }

  it("renders the barcode field with a lookup button", () => {
    renderBarcodeForm()

    expect(screen.getByLabelText("Barcode")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Look up barcode" }),
    ).toBeInTheDocument()
  })

  it("looks up the canonicalized barcode typed into the field", async () => {
    renderBarcodeForm()

    fireEvent.change(screen.getByLabelText("Barcode"), {
      target: { value: "978-0-306-40615-7" },
    })
    fireEvent.click(
      screen.getByRole("button", { name: "Look up barcode" }),
    )

    await waitFor(() =>
      expect(lookupMocks.use).toHaveBeenLastCalledWith("9780306406157"),
    )
    expect(screen.getByLabelText("Barcode")).toHaveValue("9780306406157")
  })

  it("rejects a non-barcode value without calling the API", async () => {
    renderBarcodeForm()

    fireEvent.change(screen.getByLabelText("Barcode"), {
      target: { value: "hello" },
    })
    fireEvent.click(
      screen.getByRole("button", { name: "Look up barcode" }),
    )

    expect(screen.getByLabelText("Barcode")).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByLabelText("Barcode")).toHaveAccessibleDescription(/valid barcode/i)
    expect(lookupMocks.use).not.toHaveBeenCalledWith("hello")
  })

  it("prefills empty name, description, and category from an external hit", async () => {
    lookupMocks.use.mockReturnValue({ ...idleLookup(), data: externalHit })

    renderBarcodeForm({}, "4710085200016")

    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveValue("Fresh milk"),
    )
    expect(screen.getByLabelText("Description")).toHaveValue("Brand, Dairy, 936ml")
    expect(lookupMocks.use).toHaveBeenLastCalledWith("4710085200016")
    expect(screen.getByTestId("barcode-prefill-source")).toHaveTextContent(
      "Name and description filled from Open Food Facts",
    )
  })

  it("shows the Open Food Facts attribution next to prefilled fields (Phase 57)", async () => {
    lookupMocks.use.mockReturnValue({
      ...idleLookup(),
      data: {
        ...externalHit,
        external: {
          ...externalHit.external,
          source_url: "https://world.openfoodfacts.org/product/4710085200016",
        },
      },
    })

    renderBarcodeForm({}, "4710085200016")

    expect(await screen.findByTestId("barcode-attribution")).toHaveTextContent(
      "Data from Open Food Facts, made available under the Open Database License.",
    )
    expect(screen.getByRole("link", { name: "View source page" })).toHaveAttribute(
      "href",
      "https://world.openfoodfacts.org/product/4710085200016",
    )
  })

  it("prefills name, unit and pack size from household history and says so (Phase 57)", async () => {
    lookupMocks.use.mockReturnValue({
      ...idleLookup(),
      data: {
        code: "4710085200016",
        local_matches: [],
        external: null,
        external_status: "skipped",
        cached: false,
        history: {
          name: "Soy sauce",
          description: "Kitchen staple",
          unit: "bottle",
          pack_size: 6,
          category_id: null,
          merged_into: { id: "item-9", name: "Soy sauce" },
        },
        name_matches: [],
      },
    })

    const { onSubmit } = renderBarcodeForm({}, "4710085200016")

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Soy sauce"))
    expect(screen.getByLabelText("Description")).toHaveValue("Kitchen staple")
    expect(screen.getByTestId("barcode-prefill-source")).toHaveTextContent(
      "Prefilled from household history. You can change it before saving.",
    )
    expect(screen.queryByTestId("barcode-attribution")).toBeNull()
    expect(screen.getByTestId("barcode-merged-notice")).toHaveTextContent(
      "The item with this barcode was merged into “Soy sauce”.",
    )
    expect(screen.getByRole("link", { name: "Open “Soy sauce”" })).toHaveAttribute(
      "href",
      "/items/item-9",
    )
    // 帶入不等於建立：沒有使用者送出就不會呼叫 onSubmit
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("never overwrites fields the user already filled", async () => {
    lookupMocks.use.mockReturnValue({ ...idleLookup(), data: externalHit })

    renderBarcodeForm({ name: "My own name" }, "4710085200016")

    await waitFor(() =>
      expect(screen.getByLabelText("Description")).toHaveValue(
        "Brand, Dairy, 936ml",
      ),
    )
    expect(screen.getByLabelText("Name")).toHaveValue("My own name")
  })

  it("shows a notice instead of prefilling when items already share the barcode", async () => {
    lookupMocks.use.mockReturnValue({
      ...idleLookup(),
      data: {
        code: "4710085200016",
        local_matches: [
          { id: "item-1", name: "Milk", quantity: 1, image_id: null, location_path: null },
        ],
        external: null,
        external_status: "skipped",
        cached: false,
      },
    })

    renderBarcodeForm({}, "4710085200016")

    expect(await screen.findByTestId("barcode-local-notice")).toHaveTextContent(
      "1 item(s) already share this barcode.",
    )
    expect(screen.getByLabelText("Name")).toHaveValue("")
    expect(screen.queryByTestId("barcode-prefill-source")).toBeNull()
  })
})

describe("itemFormSchema cost", () => {
  const ok = {
    name: "thing", description: "", category_id: null, location_id: null,
    quantity: 1, notes: "", tag_names: [], custom_values: {},
  }

  it("accepts empty, integer, and 2-decimal costs", () => {
    expect(itemFormSchema.safeParse({ ...ok, cost: "" }).success).toBe(true)
    expect(itemFormSchema.safeParse({ ...ok, cost: "1200" }).success).toBe(true)
    expect(itemFormSchema.safeParse({ ...ok, cost: "1200.50" }).success).toBe(true)
  })

  it("rejects more than two decimals, negatives, and non-numeric input", () => {
    for (const cost of ["1.234", "-1", "abc", "12345678901", "1."]) {
      const r = itemFormSchema.safeParse({ ...ok, cost })
      expect(r.success).toBe(false)
      if (!r.success) expect(r.error.issues[0]?.message).toBe("costInvalid")
    }
  })
})

describe("ItemForm cost field", () => {
  const defaults: ItemFormValues = {
    name: "thing",
    description: "",
    cost: "",
    category_id: null,
    location_id: null,
    quantity: 1,
    notes: "",
    image_id: null,
    tag_names: [],
    custom_values: {},
  }

  it("renders the cost input with the account currency hint", () => {
    renderItemForm(defaults)

    expect(screen.getByLabelText("Cost (NT$)")).toBeInTheDocument()
  })

  it("submits the typed cost as a string", async () => {
    const { onSubmit } = renderItemForm(defaults)

    fireEvent.change(screen.getByLabelText("Cost (NT$)"), { target: { value: "1200.50" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ cost: "1200.50" }),
        expect.anything(),
      )
    })
  })

  it("blocks submission with an inline error for too many decimals", async () => {
    const { onSubmit } = renderItemForm(defaults)

    fireEvent.change(screen.getByLabelText("Cost (NT$)"), { target: { value: "1.234" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Cost must be a number with up to 2 decimals",
    )
    expect(onSubmit).not.toHaveBeenCalled()
  })
})


describe("ItemForm submission", () => {
  const defaults: ItemFormValues = {
    name: "thing", description: "", category_id: null, location_id: null,
    quantity: 1, notes: "", image_id: null, tag_names: [], custom_values: {},
  }

  function renderPlain(props: Partial<Parameters<typeof ItemForm>[0]> = {}) {
    const onSubmit = props.onSubmit ?? vi.fn()
    const view = render(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <ItemForm
          defaultValues={defaults}
          onCancel={() => undefined}
          submitting={false}
          categories={[]}
          locations={[]}
          tagSuggestions={[]}
          {...props}
          onSubmit={onSubmit}
        />
      </NextIntlClientProvider>,
    )
    return { onSubmit, ...view }
  }

  it("keeps optional detail collapsed until asked for, and opens sections that already hold values", () => {
    const empty = renderPlain()
    expect(screen.getByLabelText("Barcode")).not.toBeVisible()
    expect(screen.getByLabelText("Notes")).not.toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Barcode and photo" }))
    expect(screen.getByLabelText("Barcode")).toBeVisible()
    empty.unmount()

    renderPlain({ defaultValues: { ...defaults, notes: "top shelf" } })
    expect(screen.getByLabelText("Notes")).toBeVisible()
  })

  it("marks the field and lists it in the summary when local validation fails", async () => {
    const { onSubmit } = renderPlain({ defaultValues: { ...defaults, name: "" } })

    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    const summary = await screen.findByRole("alert")
    expect(summary).toHaveTextContent("Name: Name is required")
    expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription("Name is required")
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("puts a server validation error on its field, reopens the section and keeps what was typed", async () => {
    const onSubmit = vi.fn().mockRejectedValue(
      new ApiError(422, { detail: [{ loc: ["body", "barcode"], msg: "String too long", type: "string_too_long", ctx: { max_length: 32 } }] }),
    )
    renderPlain({ onSubmit })
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Rice" } })

    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(screen.getByLabelText("Barcode")).toHaveAttribute("aria-invalid", "true"))
    expect(screen.getByRole("alert")).toHaveTextContent(/Barcode/)
    expect(screen.getByLabelText("Name")).toHaveValue("Rice")
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled()
  })

  it("shows a form-level message when the failure has no field", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new ApiError(500, { detail: "boom" }))
    renderPlain({ onSubmit })

    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    expect(await screen.findByRole("alert")).toBeInTheDocument()
    expect(screen.getByLabelText("Name")).toHaveValue("thing")
  })

  it("cannot be submitted twice while a save is in flight", async () => {
    let finish: () => void = () => undefined
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
    renderPlain({ onSubmit })
    const save = screen.getByRole("button", { name: "Save" })

    fireEvent.click(save)
    await waitFor(() => expect(save).toBeDisabled())
    fireEvent.submit(screen.getByRole("form", { name: "Item details" }))
    // 等重複送出的驗證跑完、被擋下之後，才讓第一次儲存完成
    await new Promise((resolve) => setTimeout(resolve, 50))
    finish()

    await waitFor(() => expect(save).toBeEnabled())
    expect(onSubmit).toHaveBeenCalledTimes(1)
    // 送出中按鈕文字不變（DESIGN §7.2）
    expect(save).toHaveTextContent("Save")
  })

  it("requires at least one unit when the new item has an expiry date", async () => {
    const { onSubmit } = renderPlain({ allowExpiryDate: true, defaultValues: { ...defaults, quantity: 0 } })

    fireEvent.change(screen.getByLabelText("Expiry date"), { target: { value: "2030-01-31" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    // 有到期日就是批次追蹤：數量欄直接說它是第一批（RO-03）
    await waitFor(() => expect(screen.getByLabelText("First batch quantity")).toHaveAttribute("aria-invalid", "true"))
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("steps quantity with the buttons and accepts full-width digits", async () => {
    const { onSubmit } = renderPlain()

    fireEvent.click(screen.getByRole("button", { name: "Increase quantity by 1" }))
    expect(screen.getByLabelText("Quantity")).toHaveValue("2")
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "１２" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ quantity: 12 }), expect.anything()))
  })

  it("restores unsaved input after a reload and can discard it", async () => {
    localStorage.setItem("draft-test", JSON.stringify({ savedAt: Date.now(), values: { name: "Half typed", notes: "remember me" } }))
    renderPlain({ draftKey: "draft-test" })

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Half typed"))
    expect(screen.getByLabelText("Notes")).toHaveValue("remember me")
    expect(screen.getByText("Restored what you had not saved.")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Clear and start over" }))

    expect(screen.getByLabelText("Name")).toHaveValue("thing")
    expect(localStorage.getItem("draft-test")).toBeNull()
  })

  // RO-05：沒存就離開（點到底部導覽、登入逾時）時內容留著，並說一聲
  it("keeps what was typed when the form is left without saving, and says so", async () => {
    const { unmount } = renderPlain({ draftKey: "draft-test" })

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Left halfway" } })
    unmount()

    const stored = JSON.parse(localStorage.getItem("draft-test") ?? "null") as { values: { name: string } } | null
    expect(stored?.values.name).toBe("Left halfway")
    expect(vi.mocked(toast.info)).toHaveBeenCalledWith("Your unsaved entry was kept", expect.objectContaining({
      action: expect.objectContaining({ label: "Continue" }),
    }))
  })

  it("does not mention a kept draft after a successful save or an explicit cancel", async () => {
    const { onSubmit, unmount } = renderPlain({ draftKey: "draft-test" })

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Saved fine" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    await waitFor(() => expect(localStorage.getItem("draft-test")).toBeNull())
    unmount()

    expect(vi.mocked(toast.info)).not.toHaveBeenCalled()
  })

  it("drops drafts older than two weeks", () => {
    localStorage.setItem("draft-test", JSON.stringify({ savedAt: Date.now() - 15 * 24 * 60 * 60 * 1000, values: { name: "Stale" } }))
    renderPlain({ draftKey: "draft-test" })

    expect(screen.getByLabelText("Name")).toHaveValue("thing")
    expect(localStorage.getItem("draft-test")).toBeNull()
  })

  it("asks the browser to confirm before a reload discards unsaved input", () => {
    renderPlain({ draftKey: "draft-test" })
    const clean = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Typing" } })
    const dirty = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(dirty)
    expect(dirty.defaultPrevented).toBe(true)
  })

  it("names tag remove buttons in the interface language", () => {
    renderPlain({ defaultValues: { ...defaults, tag_names: ["pantry"] } })

    expect(screen.getByRole("button", { name: "Remove tag pantry" })).toBeInTheDocument()
  })

  it("fills category and expiry from the photo without replacing what was entered", async () => {
    aiStatus.enabled = true
    aiMocks.suggest.mockResolvedValue({
      name: "Fish oil", description: null, category_suggestion: "Supplements", tag_suggestions: [], expiry_date: "2029-03-14",
    })
    const props = {
      allowExpiryDate: true,
      categories: [categoryNodeFixture({ id: 9, name: "Supplements" }), categoryNodeFixture({ id: 3, name: "Kitchen" })],
    }
    const first = renderPlain({ ...props, defaultValues: { ...defaults, category_id: null, image_id: "img-1" } })
    fireEvent.click(screen.getByRole("button", { name: /AI/ }))
    await waitFor(() => expect(screen.getByLabelText("Expiry date")).toHaveValue("2029-03-14"))
    expect(screen.getByText(/Check it against the package/)).toBeInTheDocument()
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith(expect.stringContaining("2029/03/14"))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(first.onSubmit).toHaveBeenCalled())
    expect(vi.mocked(first.onSubmit).mock.calls[0]![0]).toMatchObject({ category_id: 9, expiry_date: "2029-03-14" })
    first.unmount()

    const second = renderPlain({
      ...props, defaultValues: { ...defaults, category_id: 3, expiry_date: "2028-01-01", image_id: "img-1" },
    })
    fireEvent.click(screen.getByRole("button", { name: /AI/ }))
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Fish oil"))
    expect(screen.queryByText(/Check it against the package/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(second.onSubmit).toHaveBeenCalled())
    expect(vi.mocked(second.onSubmit).mock.calls[0]![0]).toMatchObject({ category_id: 3, expiry_date: "2028-01-01" })
  })

  it("hides the AI suggestion button when the server has no AI configured", () => {
    aiStatus.enabled = false
    const off = renderPlain({ defaultValues: { ...defaults, image_id: "img-1" } })
    expect(screen.queryByRole("button", { name: /AI/ })).not.toBeInTheDocument()
    off.unmount()

    aiStatus.enabled = true
    renderPlain({ defaultValues: { ...defaults, image_id: "img-1" } })
    expect(screen.getByRole("button", { name: /AI/ })).toBeInTheDocument()
  })
})
