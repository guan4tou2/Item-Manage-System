"use client"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { restoreBrowserWebPush } from "@/lib/api/channels"
import * as api from "@/lib/api/profile"
import { STALE_TIME } from "./constants"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useAccessToken } from "@/lib/auth/use-auth"

export function useMe() {
  const token = useAccessToken()
  return useQuery({ queryKey: ["profile", "me"], queryFn: () => api.getMe(token), enabled: token !== null, staleTime: STALE_TIME })
}

export function useUpdateProfile() {
  const token = useAccessToken()
  const qc = useQueryClient()
  const setAuth = useAuthStore((s) => s.setAuth)
  return useMutation({
    mutationFn: (body: api.UserProfileUpdate) => api.updateProfile(body, token),
    onSuccess: (user) => {
      const currentToken = useAuthStore.getState().accessToken ?? ""
      setAuth(currentToken, user)
      qc.invalidateQueries({ queryKey: ["profile"] })
    },
  })
}

export function useChangePassword() {
  const token = useAccessToken()
  const setAccessToken = useAuthStore((s) => s.setAccessToken)
  return useMutation({
    mutationFn: (body: api.PasswordChangeBody) => api.changePassword(body, token),
    // 改密碼會讓所有舊 token 失效：必須把新 access token 寫回 store，否則下一個請求就 401
    onSuccess: (result) => {
      setAccessToken(result.access_token)
      void restoreBrowserWebPush(result.access_token)
    },
  })
}

export function useBootstrapAdmin() {
  const token = useAccessToken()
  const qc = useQueryClient()
  const setAuth = useAuthStore((s) => s.setAuth)
  return useMutation({
    mutationFn: () => api.bootstrapAdmin(token),
    onSuccess: (user) => {
      const currentToken = useAuthStore.getState().accessToken ?? ""
      setAuth(currentToken, user)
      qc.invalidateQueries({ queryKey: ["profile"] })
    },
  })
}

/**
 * 站台是否還沒有管理員（舊資料庫或開放註冊）。只在目前使用者不是管理員時查詢；
 * 舊版伺服器沒有這個端點時視為不可用，不重試。
 */
export function useBootstrapAdminStatus(enabled: boolean) {
  const token = useAccessToken()
  return useQuery({
    queryKey: ["profile", "bootstrap-admin"],
    queryFn: () => api.getBootstrapAdminStatus(token),
    enabled: enabled && token !== null,
    retry: false,
    staleTime: STALE_TIME,
  })
}
