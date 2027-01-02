"use client"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import * as api from "@/lib/api/oauth"
import { useAuthStore } from "@/lib/auth/auth-store"
import { useAccessToken } from "@/lib/auth/use-auth"

const KEY = ["login-methods"] as const

export function useLoginMethods() {
  const token = useAccessToken()
  return useQuery({
    queryKey: KEY,
    queryFn: () => api.getLoginMethods(token),
    enabled: token !== null,
  })
}

export function useUnlinkIdentity() {
  const token = useAccessToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (provider: api.OAuthProvider) => api.unlinkIdentity(provider, token),
    onSuccess: (methods) => qc.setQueryData(KEY, methods),
  })
}

export function useSetInitialPassword() {
  const token = useAccessToken()
  const qc = useQueryClient()
  const setAccessToken = useAuthStore((s) => s.setAccessToken)
  return useMutation({
    mutationFn: (newPassword: string) => api.setInitialPassword(newPassword, token),
    // 與改密碼相同：舊 token 全部失效，必須把新的 access token 寫回 store。
    onSuccess: (result) => {
      setAccessToken(result.access_token)
      void qc.invalidateQueries({ queryKey: KEY })
    },
  })
}
