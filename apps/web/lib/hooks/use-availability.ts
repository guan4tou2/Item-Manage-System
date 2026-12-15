'use client'
import type { components } from '@ims/api-types'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api/client'
import { useAccessToken } from '@/lib/auth/use-auth'

export function useAvailability(id: string) {
  const accessToken = useAccessToken()
  return useQuery<components['schemas']['Availability']>({
    queryKey: ['items', id, 'availability'],
    enabled: !!accessToken && !!id,
    staleTime: 0,
    queryFn: async () => (await apiFetch('/living/availability/' + id, { accessToken })).json(),
  })
}
