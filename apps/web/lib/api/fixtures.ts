// 測試用的資料建構函式。API 型別新增必填欄位時只要改這裡，
// 各測試只寫自己在意的欄位。
import type { CategoryRead, CategoryTreeNode } from "./categories"
import type { ItemRead } from "./items"
import type { LocationRead, LocationTreeNode } from "./locations"

export function itemFixture(overrides: Partial<ItemRead> = {}): ItemRead {
  return {
    id: "item-1",
    name: "Item",
    description: null,
    quantity: 1,
    min_quantity: null,
    track_batches: false,
    notes: null,
    is_favorite: false,
    image_id: null,
    warehouse_id: null,
    owner_id: "owner-1",
    owner_username: "owner",
    can_edit: true,
    can_delete: true,
    loans_active: 0,
    loan_due: null,
    loan_overdue: false,
    created_at: "2026-06-23T00:00:00Z",
    updated_at: "2026-06-23T00:00:00Z",
    category: null,
    location: null,
    tags: [],
    ...overrides,
  }
}

export function locationFixture(overrides: Partial<LocationRead> = {}): LocationRead {
  const name = overrides.name ?? "Location"
  return {
    id: 1,
    parent_id: null,
    name,
    kind: null,
    sort_order: 0,
    floor_plan_image_id: null,
    path: name,
    owner_id: "owner-1",
    household_id: null,
    can_edit: true,
    ...overrides,
  }
}

export function locationNodeFixture(
  overrides: Partial<LocationTreeNode> = {},
): LocationTreeNode {
  return {
    ...locationFixture(overrides),
    item_count: 0,
    children: [],
    ...overrides,
  }
}

export function categoryFixture(overrides: Partial<CategoryRead> = {}): CategoryRead {
  return {
    id: 1,
    name: "Category",
    parent_id: null,
    owner_id: "owner-1",
    household_id: null,
    can_edit: true,
    ...overrides,
  }
}

export function categoryNodeFixture(
  overrides: Partial<CategoryTreeNode> = {},
): CategoryTreeNode {
  return {
    ...categoryFixture(overrides),
    children: [],
    ...overrides,
  }
}
