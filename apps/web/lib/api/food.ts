import type { components } from '@ims/api-types'
import { apiFetch } from './client'

type Schemas = components['schemas']
export type FoodStock = Schemas['FoodStock']
type FoodOverview = Schemas['FoodOverview']
type HouseholdAssignee = Schemas['Assignee']

export async function listFoodOverview(month: string, token: string | null): Promise<FoodOverview> {
  return (await apiFetch('/home/food?month=' + encodeURIComponent(month), { accessToken: token })).json()
}

export async function listItemFood(itemId: string, token: string | null): Promise<FoodStock[]> {
  return (await apiFetch(`/home/items/${itemId}/food`, { accessToken: token })).json()
}

export async function listHouseholdAssignees(itemId: string, token: string | null): Promise<HouseholdAssignee[]> {
  return (await apiFetch(`/home/items/${itemId}/assignees`, { accessToken: token })).json()
}
