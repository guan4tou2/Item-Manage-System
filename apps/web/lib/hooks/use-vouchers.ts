"use client"

import { useQuery } from "@tanstack/react-query"

import { getVoucher, listVouchers } from "@/lib/api/vouchers"
import { useAccessToken } from "@/lib/auth/use-auth"

export function useVouchers() {
  const token = useAccessToken()
  return useQuery({ queryKey: ["vouchers"], queryFn: () => listVouchers(token), enabled: token !== null })
}

/** 家人可能正在別的櫃檯用同一張：打開時與切回來時都重新確認。 */
export function useVoucher(id: string) {
  const token = useAccessToken()
  return useQuery({
    queryKey: ["vouchers", id], queryFn: () => getVoucher(id, token), enabled: token !== null,
    staleTime: 0, refetchOnWindowFocus: "always", refetchInterval: 15_000,
  })
}
