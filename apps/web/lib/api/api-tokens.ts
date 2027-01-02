import { apiFetch } from "./client"

/** `assistant_*` 只能給 AI 助理連接用（設定 → AI 助理）；`full` 是整個帳號的權限。 */
export type TokenAccess = "full" | "assistant_read" | "assistant_write"

export interface ApiTokenRead {
  id: string
  name: string
  access: TokenAccess
  last_used_at: string | null
  created_at: string
}

export interface ApiTokenCreated extends ApiTokenRead {
  token: string
}

export async function listTokens(token: string | null): Promise<ApiTokenRead[]> {
  return (await apiFetch("/users/me/tokens", { accessToken: token })).json()
}

export async function createToken(
  name: string, token: string | null, access: TokenAccess = "full", currentPassword?: string,
): Promise<ApiTokenCreated> {
  return (await apiFetch("/users/me/tokens", {
    method: "POST",
    accessToken: token,
    body: JSON.stringify({ name, access, current_password: currentPassword || undefined }),
  })).json()
}

export async function deleteToken(id: string, token: string | null): Promise<void> {
  await apiFetch(`/users/me/tokens/${id}`, { method: "DELETE", accessToken: token })
}
