'use client'

import { useMutation } from '@tanstack/react-query'

import { apiFetch } from '@/lib/api/client'
import { useAuthStore } from './auth-store'
import { clearSignOutPending, markSignOutPending, stopBrowserPush } from './sign-out'
import type { paths } from '@ims/api-types'

type LoginBody = paths['/api/auth/login']['post']['requestBody']['content']['application/json']
// Phase 54：`invite_token` 另外宣告，產生的型別重新生成前後都能通過型別檢查。
type RegisterBody = paths['/api/auth/register']['post']['requestBody']['content']['application/json'] & {
  invite_token?: string | null
}
type TokenResponse = paths['/api/auth/login']['post']['responses']['200']['content']['application/json']

export function useLogin() {
  const setAuth = useAuthStore((s) => s.setAuth)
  return useMutation({
    mutationFn: async (body: LoginBody) => {
      const res = await apiFetch('/auth/login', { method: 'POST', body: JSON.stringify(body) })
      return (await res.json()) as TokenResponse
    },
    onSuccess: (data) => {
      setAuth(data.access_token, data.user)
    },
  })
}

export function useRegister() {
  const setAuth = useAuthStore((s) => s.setAuth)
  return useMutation({
    mutationFn: async (body: RegisterBody) => {
      const res = await apiFetch('/auth/register', { method: 'POST', body: JSON.stringify(body) })
      return (await res.json()) as TokenResponse
    },
    onSuccess: (data) => {
      setAuth(data.access_token, data.user)
    },
  })
}

export function useLogout() {
  const clear = useAuthStore((s) => s.clear)
  return useMutation({
    mutationFn: async () => {
      markSignOutPending()
      await stopBrowserPush(useAuthStore.getState().accessToken)
      await apiFetch('/auth/logout', { method: 'POST' })
      clearSignOutPending()
    },
    // 連不到伺服器也要清掉：不能讓下一個使用這台裝置的人接著用。
    onSettled: () => clear(),
  })
}

/** 登出所有裝置：後端遞增 session 版本並清 refresh cookie；成功後清 store（導頁由呼叫端處理）。 */
export function useLogoutAll() {
  const clear = useAuthStore((s) => s.clear)
  const token = useAuthStore((s) => s.accessToken)
  return useMutation({
    mutationFn: async () => {
      await apiFetch('/auth/logout-all', { method: 'POST', accessToken: token })
    },
    onSuccess: () => clear(),
  })
}

export function useCurrentUser() {
  return useAuthStore((s) => s.user)
}

export function useAccessToken() {
  return useAuthStore((s) => s.accessToken)
}
