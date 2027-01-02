import type { paths } from "@ims/api-types"
import { apiFetch } from "./client"

export type GroupSummary = paths["/api/groups"]["get"]["responses"]["200"]["content"]["application/json"][number]
export type GroupDetail = paths["/api/groups/{group_id}"]["get"]["responses"]["200"]["content"]["application/json"]
export type GroupMember = GroupDetail["members"][number]
export type GroupCreateBody = paths["/api/groups"]["post"]["requestBody"]["content"]["application/json"]
export type GroupUpdateBody = paths["/api/groups/{group_id}"]["patch"]["requestBody"]["content"]["application/json"]
export type GroupAddMemberBody = paths["/api/groups/{group_id}/members"]["post"]["requestBody"]["content"]["application/json"]
export type GroupAssignableRole = GroupAddMemberBody["role"]

export async function listGroups(token: string | null): Promise<GroupSummary[]> {
  return (await apiFetch("/groups", { accessToken: token })).json()
}
export async function createGroup(body: GroupCreateBody, token: string | null): Promise<GroupSummary> {
  return (await apiFetch("/groups", { method: "POST", accessToken: token, body: JSON.stringify(body) })).json()
}
export async function getGroup(id: string, token: string | null): Promise<GroupDetail> {
  return (await apiFetch(`/groups/${id}`, { accessToken: token })).json()
}
export async function updateGroup(id: string, body: GroupUpdateBody, token: string | null): Promise<GroupSummary> {
  return (await apiFetch(`/groups/${id}`, { method: "PATCH", accessToken: token, body: JSON.stringify(body) })).json()
}
export async function deleteGroup(id: string, token: string | null): Promise<void> {
  await apiFetch(`/groups/${id}`, { method: "DELETE", accessToken: token })
}
export async function addGroupMember(groupId: string, body: GroupAddMemberBody, token: string | null): Promise<GroupMember> {
  return (await apiFetch(`/groups/${groupId}/members`, { method: "POST", accessToken: token, body: JSON.stringify(body) })).json()
}
export async function updateGroupMemberRole(
  groupId: string,
  userId: string,
  role: GroupAssignableRole,
  token: string | null,
): Promise<GroupMember> {
  return (
    await apiFetch(`/groups/${groupId}/members/${userId}`, {
      method: "PATCH",
      accessToken: token,
      body: JSON.stringify({ role }),
    })
  ).json()
}
export async function removeGroupMember(groupId: string, userId: string, token: string | null): Promise<void> {
  await apiFetch(`/groups/${groupId}/members/${userId}`, { method: "DELETE", accessToken: token })
}

export async function createGroupInvitation(
  groupId: string, role: "editor" | "viewer", token: string | null, viewerHours?: number,
): Promise<{ token: string; expires_at: string }> {
  return (await apiFetch(`/groups/${groupId}/invitation`, {
    method: "POST", accessToken: token, body: JSON.stringify({ role, viewer_hours: viewerHours }),
  })).json()
}

export async function joinGroup(inviteToken: string, token: string): Promise<GroupSummary> {
  return (await apiFetch("/groups/join", {
    method: "POST", accessToken: token, body: JSON.stringify({ token: inviteToken }),
  })).json()
}

export async function transferGroupOwnership(groupId: string, userId: string, token: string | null): Promise<GroupSummary> {
  return (await apiFetch(`/groups/${groupId}/transfer-ownership`, {
    method: "POST", accessToken: token, body: JSON.stringify({ user_id: userId }),
  })).json()
}

/**
 * 邀請連結的內容（`POST /groups/join/preview`，不需登入、不消耗邀請）。
 * 型別手寫：`packages/api-types` 尚未重新產生。
 */
export interface GroupInvitePreview {
  group_id: string
  group_name: string
  owner_username: string
  member_count: number
  role: "editor" | "viewer"
  viewer_hours: number | null
  expires_at: string
}

/** 邀請 token 放在 body，不進網址。 */
export async function previewGroupInvitation(inviteToken: string): Promise<GroupInvitePreview> {
  return (await apiFetch("/groups/join/preview", {
    method: "POST", body: JSON.stringify({ token: inviteToken }),
  })).json()
}
