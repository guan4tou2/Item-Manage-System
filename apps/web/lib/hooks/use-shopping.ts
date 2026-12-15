"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { NetworkError } from "@/lib/api/client"
import * as api from "@/lib/api/shopping"
import { useAccessToken } from "@/lib/auth/use-auth"

const retryOnce = (failures: number, error: Error) => failures < 1 && error instanceof NetworkError

export function useShopping(filters: api.ShoppingFilters) {
  const token = useAccessToken()
  return useQuery({
    queryKey: ["shopping", filters],
    queryFn: () => api.listShopping(filters, token),
    enabled: token !== null,
    refetchInterval: 30_000,
  })
}

export function useShoppingEvents(id: string, enabled: boolean) {
  const token = useAccessToken()
  return useQuery({
    queryKey: ["shopping", "events", id],
    queryFn: () => api.shoppingEvents(id, token),
    enabled: token !== null && enabled,
  })
}

export function useAddToShopping() {
  const token = useAccessToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: api.ShoppingCreate) => api.addToShopping(body, token),
    retry: retryOnce,
    onSettled: () => qc.invalidateQueries({ queryKey: ["shopping"] }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["home"] }),
  })
}

export function useChangeShopping(id: string) {
  const token = useAccessToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: api.ShoppingChange) => api.changeShopping(id, body, token),
    retry: retryOnce,
    onSettled: () => qc.invalidateQueries({ queryKey: ["shopping"] }),
    onSuccess: (_, command) => {
      if (["receive", "return"].includes(command.action)) {
        void qc.invalidateQueries({ queryKey: ["settlement"] })
      }
      for (const key of ["receive", "return"].includes(command.action)
        ? ["home", "items", "stats", "batches", "item-history", "inventory", "living", "handoff", "notifications", "ai-drafts", "ai-receipts"]
        : ["home"]) {
        void qc.invalidateQueries({ queryKey: [key] })
      }
    },
  })
}

export function useShoppingBudget(scope: string, month: string, currency: string, enabled: boolean) {
  const token = useAccessToken()
  const qc = useQueryClient()
  const body = { month, currency, household_id: scope === "personal" || scope === "all" ? undefined : scope }
  const key = ["shopping", "budget", body]
  const query = useQuery({
    queryKey: key, queryFn: () => api.shoppingBudget(body, token),
    enabled: token !== null && enabled,
  })
  const save = useMutation({
    mutationFn: (amount: string) => api.saveShoppingBudget({ ...body, amount }, token),
    onSuccess: (value) => qc.setQueryData(key, value),
  })
  return { query, save }
}

export function useShoppingPrices(id: string | null, enabled: boolean) {
  const token = useAccessToken()
  return useQuery({
    queryKey: ["shopping", "prices", id],
    queryFn: () => api.shoppingPrices(id!, token),
    enabled: token !== null && !!id && enabled,
  })
}

export function useFrequentShopping(scope: string, enabled: boolean) {
  const token = useAccessToken()
  return useQuery({
    queryKey: ["shopping", "frequent", scope],
    queryFn: () => api.frequentShopping(scope, token),
    enabled: token !== null && enabled,
  })
}
