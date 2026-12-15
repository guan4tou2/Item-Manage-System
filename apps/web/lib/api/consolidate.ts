import type { components } from '@ims/api-types'
import { apiFetch } from './client'

type Schemas = components['schemas']
export type MergeRecord = Schemas['MergeRead']
type DuplicatePair = Schemas['DuplicatePair']
type Consolidation = Schemas['ItemConsolidation']
type History = Schemas['SourceHistory']

export async function listDuplicates(accessToken: string | null): Promise<DuplicatePair[]> {
  return (await apiFetch('/consolidate/duplicates', { accessToken })).json()
}

export async function getConsolidation(id: string, accessToken: string | null): Promise<Consolidation> {
  return (await apiFetch(`/consolidate/items/${id}`, { accessToken })).json()
}

export async function getMergeHistory(id: string, mergeId: string, accessToken: string | null): Promise<History> {
  return (await apiFetch(`/consolidate/items/${id}/merges/${mergeId}/history`, { accessToken })).json()
}

type ObjectBody = Record<string, string | number | null>
export async function writeConsolidation<T>(
  id: string, suffix: string, method: 'POST' | 'DELETE' | 'PATCH', accessToken: string | null, body?: ObjectBody,
): Promise<T> {
  const res = await apiFetch(`/consolidate/items/${id}/${suffix}`, {
    method, accessToken,
    ...(body && { body: JSON.stringify(body) }),
  })
  return res.status === 204 ? undefined as T : res.json()
}
