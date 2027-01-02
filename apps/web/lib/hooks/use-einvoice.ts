"use client"

import { useCallback, useMemo, useReducer } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import * as api from "@/lib/api/einvoice"
import { useAccessToken } from "@/lib/auth/use-auth"
import {
  captureCodes,
  captureReducer,
  classifyEinvoiceQr,
  EMPTY_CAPTURE,
  type EinvoiceCapture,
} from "@/lib/scan/einvoice"

export interface EinvoiceCaptureState extends EinvoiceCapture {
  /** 已讀到至少一個電子發票條碼。 */
  active: boolean
  /** 交給掃描結果；是電子發票條碼就收下並回 `true`。 */
  offer: (payload: string) => boolean
  skip: () => void
  reset: () => void
}

/** 收集左右兩個條碼（純狀態，不需 QueryClient；掃描器本體使用）。 */
export function useEinvoiceCapture(): EinvoiceCaptureState {
  const [state, dispatch] = useReducer(captureReducer, EMPTY_CAPTURE)
  const offer = useCallback((payload: string) => {
    if (classifyEinvoiceQr(payload) === null) return false
    dispatch({ type: "scan", payload })
    return true
  }, [])
  const skip = useCallback(() => dispatch({ type: "skipRight" }), [])
  const reset = useCallback(() => dispatch({ type: "reset" }), [])
  return useMemo(
    () => ({
      ...state,
      active: state.left !== null || state.right !== null,
      offer,
      skip,
      reset,
    }),
    [state, offer, skip, reset],
  )
}

const PREVIEW_KEY = ["einvoice-preview"] as const
/** 收據草稿佇列的快取前綴（與 `use-ai-drafts` 相同）。 */
const DRAFTS_KEY = ["ai-drafts"] as const

/** 解析預覽；是否匯入過必須即時，所以不留快取。 */
export function useEinvoicePreview(capture: Pick<EinvoiceCapture, "left" | "right">) {
  const token = useAccessToken()
  const codes = captureCodes(capture)
  return useQuery({
    queryKey: [...PREVIEW_KEY, codes],
    queryFn: () => api.parseEinvoice(codes as string[], token),
    enabled: token !== null && codes !== null,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  })
}

export function useImportEinvoice() {
  const token = useAccessToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ codes, merchant }: { codes: string[]; merchant: string | null }) =>
      api.importEinvoice(codes, merchant, token),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: DRAFTS_KEY })
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: PREVIEW_KEY })
    },
  })
}
