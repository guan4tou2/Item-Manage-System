import { apiFetch } from "./client"

export type InviteStatus = "active" | "expired" | "used_up" | "revoked"
export type InviteGroupRole = "admin" | "editor" | "viewer"

export interface InviteRead {
  id: string
  token_prefix: string
  note: string | null
  status: InviteStatus
  expires_at: string
  max_uses: number
  use_count: number
  group_id: string | null
  group_name: string | null
  group_role: InviteGroupRole | null
  created_by_username: string | null
  created_at: string
  last_used_at: string | null
  revoked_at: string | null
}

export interface InviteCreated extends InviteRead {
  /** 只在建立當下回傳一次。 */
  token: string
}

export interface InviteCreateBody {
  note?: string
  expires_in_days: number
  max_uses: number
  group_id?: string
  group_role?: InviteGroupRole
}

export async function listInvites(token: string | null): Promise<InviteRead[]> {
  return (await apiFetch("/admin/invites", { accessToken: token })).json()
}

export async function createInvite(
  body: InviteCreateBody,
  token: string | null,
): Promise<InviteCreated> {
  return (await apiFetch("/admin/invites", {
    method: "POST",
    accessToken: token,
    body: JSON.stringify(body),
  })).json()
}

export async function revokeInvite(id: string, token: string | null): Promise<void> {
  await apiFetch(`/admin/invites/${id}`, { method: "DELETE", accessToken: token })
}
