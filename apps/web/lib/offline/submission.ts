import type { ItemFormValues } from "@/components/items/item-form"
import { saveItemCustomValues, type CustomFieldRead } from "@/lib/api/customization"
import { createItem, type ItemCreate, type ItemRead } from "@/lib/api/items"
import { createBody } from "./steps"

export interface ItemSubmission {
  values: ItemFormValues
  trackBatches: boolean
  customFields: CustomFieldRead[]
}

/** 建立成功後的補充步驟失敗不可重建物品。 */
export async function submitItem(
  draft: ItemSubmission,
  key: string,
  token: string | null,
  create: (body: ItemCreate) => Promise<ItemRead> = (body) => createItem(body, token, key),
) {
  const { values } = draft
  // 批次追蹤與第一批隨建立一次送出（RO-03），不再補一個 POST /batches
  const item = await create(createBody(values, draft.trackBatches))
  let partial: "custom" | null = null
  try {
    await saveItemCustomValues(item.id, draft.customFields, values.custom_values, token)
  } catch {
    partial = "custom"
  }
  return { item, partial }
}
