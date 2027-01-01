import type { paths } from '@ims/api-types'

import { apiFetch } from './client'

export type LineBindingStatus =
  paths['/api/channels/line/binding']['get']['responses']['200']['content']['application/json']

export type LineBindingCode =
  paths['/api/channels/line/binding-code']['post']['responses']['200']['content']['application/json']

export type LineGroupStatus =
  paths['/api/groups/{group_id}/line']['get']['responses']['200']['content']['application/json']

export type LineGroupSettings =
  paths['/api/groups/{group_id}/line']['patch']['requestBody']['content']['application/json']

export type LinePushMode = NonNullable<LineGroupSettings['push_mode']>

export async function getLineBindingStatus(token: string | null): Promise<LineBindingStatus> {
  return (await apiFetch('/channels/line/binding', { accessToken: token })).json()
}

export async function createLineBindingCode(token: string | null): Promise<LineBindingCode> {
  return (
    await apiFetch('/channels/line/binding-code', { method: 'POST', accessToken: token })
  ).json()
}

export async function getLineGroupStatus(
  groupId: string,
  token: string | null,
): Promise<LineGroupStatus> {
  return (await apiFetch(`/groups/${groupId}/line`, { accessToken: token })).json()
}

export async function createLineGroupBindingCode(
  groupId: string,
  token: string | null,
): Promise<LineBindingCode> {
  return (
    await apiFetch(`/groups/${groupId}/line/binding-code`, {
      method: 'POST',
      accessToken: token,
    })
  ).json()
}

export async function updateLineGroupSettings(
  groupId: string,
  body: LineGroupSettings,
  token: string | null,
): Promise<LineGroupStatus> {
  return (
    await apiFetch(`/groups/${groupId}/line`, {
      method: 'PATCH',
      accessToken: token,
      body: JSON.stringify(body),
    })
  ).json()
}

export async function unbindLineGroup(groupId: string, token: string | null): Promise<void> {
  await apiFetch(`/groups/${groupId}/line`, { method: 'DELETE', accessToken: token })
}
