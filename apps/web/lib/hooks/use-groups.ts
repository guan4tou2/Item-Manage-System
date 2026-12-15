"use client"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import * as api from "@/lib/api/groups"
import { STALE_TIME } from "./constants"
import { useAccessToken } from "@/lib/auth/use-auth"

function invalidateHouseholdAccess(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: ["groups"] })
  void qc.resetQueries({ queryKey: ["items"] })
  void qc.invalidateQueries({ queryKey: ["profile"] })
}

export function useGroups() {
  const token = useAccessToken()
  return useQuery({ queryKey: ["groups", "index"], queryFn: () => api.listGroups(token), enabled: token !== null, staleTime: STALE_TIME })
}
export function useGroup(id: string | null) {
  const token = useAccessToken()
  return useQuery({ queryKey: ["groups", "detail", id], queryFn: () => api.getGroup(id as string, token), enabled: token !== null && id !== null, staleTime: STALE_TIME })
}
export function useCreateGroup() {
  const token = useAccessToken(); const qc = useQueryClient()
  return useMutation({ mutationFn: (body: api.GroupCreateBody) => api.createGroup(body, token), onSuccess: () => qc.invalidateQueries({ queryKey: ["groups"] }) })
}
export function useUpdateGroup(id: string) {
  const token = useAccessToken(); const qc = useQueryClient()
  return useMutation({ mutationFn: (body: api.GroupUpdateBody) => api.updateGroup(id, body, token), onSuccess: () => qc.invalidateQueries({ queryKey: ["groups"] }) })
}
export function useDeleteGroup() {
  const token = useAccessToken(); const qc = useQueryClient()
  return useMutation({ mutationFn: (id: string) => api.deleteGroup(id, token), onSuccess: () => invalidateHouseholdAccess(qc) })
}
export function useAddGroupMember(groupId: string) {
  const token = useAccessToken(); const qc = useQueryClient()
  return useMutation({ mutationFn: (body: api.GroupAddMemberBody) => api.addGroupMember(groupId, body, token), onSuccess: () => qc.invalidateQueries({ queryKey: ["groups"] }) })
}
export function useUpdateMemberRole(groupId: string) {
  const token = useAccessToken(); const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: api.GroupAssignableRole }) =>
      api.updateGroupMemberRole(groupId, userId, role, token),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["groups"] }),
  })
}
export function useRemoveGroupMember(groupId: string) {
  const token = useAccessToken(); const qc = useQueryClient()
  return useMutation({ mutationFn: (userId: string) => api.removeGroupMember(groupId, userId, token), onSuccess: () => invalidateHouseholdAccess(qc) })
}
