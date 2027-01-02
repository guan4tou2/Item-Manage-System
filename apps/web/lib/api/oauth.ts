import { apiFetch } from "./client"

export type OAuthProvider = "line" | "google"

export const OAUTH_PROVIDERS: readonly OAuthProvider[] = ["line", "google"]

export interface AuthOptions {
  providers: OAuthProvider[]
  registration_mode: "open" | "invite"
  invite_required: boolean
}

export interface InviteCheck {
  valid: boolean
  group_name: string | null
  expires_at: string | null
}

export interface OAuthPending {
  provider: OAuthProvider
  display_name: string | null
  suggested_email: string | null
}

export interface IdentityRead {
  provider: OAuthProvider
  display_name: string | null
  email: string | null
  created_at: string
  last_login_at: string | null
}

export interface LoginMethods {
  has_password: boolean
  identities: IdentityRead[]
  providers: OAuthProvider[]
}

export interface OAuthStartBody {
  invite_token?: string
  next?: string
}

export async function getAuthOptions(): Promise<AuthOptions> {
  return (await apiFetch("/auth/options")).json()
}

/** 邀請 token 放在 body，不進網址。 */
export async function checkInvite(token: string): Promise<InviteCheck> {
  return (await apiFetch("/auth/invites/check", {
    method: "POST",
    body: JSON.stringify({ token }),
  })).json()
}

/** 建立登入流程並取得供應商的授權網址；呼叫端再以 `window.location.assign` 前往。 */
export async function startOAuth(provider: OAuthProvider, body: OAuthStartBody): Promise<string> {
  const res = await apiFetch(`/auth/oauth/${provider}/start`, {
    method: "POST",
    body: JSON.stringify(body),
  })
  return ((await res.json()) as { authorization_url: string }).authorization_url
}

export async function getPendingOAuth(): Promise<OAuthPending> {
  return (await apiFetch("/auth/oauth/pending")).json()
}

export async function getLoginMethods(token: string | null): Promise<LoginMethods> {
  return (await apiFetch("/users/me/login-methods", { accessToken: token })).json()
}

export async function unlinkIdentity(
  provider: OAuthProvider,
  token: string | null,
): Promise<LoginMethods> {
  return (await apiFetch(`/users/me/identities/${provider}`, {
    method: "DELETE",
    accessToken: token,
  })).json()
}

export async function setInitialPassword(
  newPassword: string,
  token: string | null,
): Promise<{ access_token: string }> {
  return (await apiFetch("/users/me/initial-password", {
    method: "POST",
    accessToken: token,
    body: JSON.stringify({ new_password: newPassword }),
  })).json()
}

/** 已登入者連結外部帳號：取得授權網址（流程 cookie 由後端設定）。 */
export async function startLink(
  provider: OAuthProvider, token: string | null, currentPassword?: string,
): Promise<string> {
  const res = await apiFetch(`/users/me/identities/${provider}/link`, {
    method: "POST",
    accessToken: token,
    body: JSON.stringify({ current_password: currentPassword || undefined }),
  })
  return ((await res.json()) as { authorization_url: string }).authorization_url
}
