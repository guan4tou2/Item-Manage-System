'use client'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as api from '@/lib/api/loans'
import { STALE_TIME } from './constants'
import { useAccessToken } from '@/lib/auth/use-auth'

export function useLoans(itemId: string) {
  const token = useAccessToken()
  return useQuery({
    queryKey: ['loans', itemId],
    queryFn: () => api.listLoans(itemId, token),
    enabled: token !== null,
    staleTime: STALE_TIME,
  })
}
export function useCreateLoan(itemId: string) {
  const token = useAccessToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: api.LoanCreateBody) => api.createLoan(itemId, body, token),
    onSuccess: () =>
      Promise.all(
        ['loans', 'stats', 'items'].map((key) => qc.invalidateQueries({ queryKey: [key] })),
      ),
  })
}
export function useReturnLoan(itemId: string) {
  const token = useAccessToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: string | { id: string; quantity: number }) =>
      typeof input === 'string'
        ? api.returnLoan(itemId, input, token)
        : api.returnLoan(itemId, input.id, token, input.quantity),
    onSuccess: () =>
      Promise.all(
        ['loans', 'stats', 'items'].map((key) => qc.invalidateQueries({ queryKey: [key] })),
      ),
  })
}
export function useDeleteLoan(itemId: string) {
  const token = useAccessToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (loanId: string) => api.deleteLoan(itemId, loanId, token),
    onSuccess: () =>
      Promise.all(
        ['loans', 'stats', 'items'].map((key) => qc.invalidateQueries({ queryKey: [key] })),
      ),
  })
}
