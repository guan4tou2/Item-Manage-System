import { beforeEach, expect, it, vi } from "vitest"
import { saveItemCustomValues } from "@/lib/api/customization"
import { createItem, type ItemRead } from "@/lib/api/items"
import { submitItem, type ItemSubmission } from "./submission"

vi.mock("@/lib/api/customization", () => ({ saveItemCustomValues: vi.fn() }))
vi.mock("@/lib/api/items", () => ({ createItem: vi.fn() }))
const draft: ItemSubmission = {
  values: { name: "電池", quantity: 4, cost: "15.50", category_id: null, location_id: 2, image_id: "image", tag_names: ["備品"], custom_values: { "1": "值" } },
  trackBatches: true, customFields: [{ id: 1 } as never],
}
beforeEach(() => { vi.resetAllMocks(); vi.mocked(createItem).mockResolvedValue({ id: "item" } as ItemRead) })

it("線上與重放共用相同 payload、key 與依序後續步驟", async () => {
  const order: string[] = []
  vi.mocked(createItem).mockImplementation(async () => { order.push("item"); return { id: "item" } as ItemRead })
  vi.mocked(saveItemCustomValues).mockImplementation(async () => { order.push("custom") })
  const result = await submitItem(draft, "key", "token")
  // 批次追蹤與表單上的數量隨建立一次送出，不再補 POST /batches（RO-03）
  expect(createItem).toHaveBeenCalledWith({ track_batches: true, name: "電池", quantity: 4, cost: "15.50", category_id: undefined, location_id: 2, image_id: "image", tag_names: ["備品"], description: undefined, barcode: undefined, notes: undefined }, "token", "key")
  expect(saveItemCustomValues).toHaveBeenCalledWith("item", draft.customFields, { "1": "值" }, "token")
  expect(order).toEqual(["item", "custom"])
  expect(result.partial).toBeNull()
})
it("未啟用追蹤時不送 track_batches", async () => {
  await submitItem({ ...draft, trackBatches: false }, "key", "token")
  expect(vi.mocked(createItem).mock.calls[0]?.[0]).not.toHaveProperty("track_batches")
  expect(saveItemCustomValues).toHaveBeenCalled()
})
it("到期日隨建立送出，成為第一批的到期日", async () => {
  await submitItem({ ...draft, values: { ...draft.values, expiry_date: "2027-03-01" } }, "key", "token")
  expect(vi.mocked(createItem).mock.calls[0]?.[0]).toMatchObject({ track_batches: true, quantity: 4, expiry_date: "2027-03-01" })
})
it("數量 0 的批次物品不帶到期日（尚未進貨，伺服器不建批次）", async () => {
  await submitItem({ ...draft, values: { ...draft.values, quantity: 0, expiry_date: "2027-03-01" } }, "key", "token")
  const body = vi.mocked(createItem).mock.calls[0]?.[0]
  expect(body).toMatchObject({ track_batches: true, quantity: 0 })
  expect(body).not.toHaveProperty("expiry_date")
})
it("自訂欄位失敗回報 partial，不拋出可再次建立的例外", async () => {
  vi.mocked(saveItemCustomValues).mockRejectedValue(new Error("錯誤"))
  expect((await submitItem(draft, "key", "token")).partial).toBe("custom")
})
