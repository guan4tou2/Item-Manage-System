"use client"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import * as api from "@/lib/api/invites"
import { useAccessToken } from "@/lib/auth/use-auth"

const KEY = ["admin", "invites"] as const

export function useInvites() {
  const token = useAccessToken()
  return useQuery({
    queryKey: KEY,
    queryFn: () => api.listInvites(token),
    enabled: token !== null,
  })
}

export function useCreateInvite() {
  const token = useAccessToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: api.InviteCreateBody) => api.createInvite(body, token),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  })
}

export function useRevokeInvite() {
  const token = useAccessToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.revokeInvite(id, token),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  })
}
