/**
 * 上傳被伺服器拒絕的原因（RO-06）。`POST /api/images`、`/api/living/attachments`、CSV 匯入回的是物件：
 * `413 {code: "file_too_large", max_bytes}`、`415 {code: "unsupported_media_type", allowed}`、
 * `400 {code: "empty_file"}`。超過 nginx 上限時是沒有 JSON 的 413，這時不知道上限是多少。
 */
export type UploadRejection =
  | { kind: "too_large"; maxBytes: number | null }
  | { kind: "type"; allowed: string[] }
  | { kind: "empty" }

export function uploadRejection(error: unknown): UploadRejection | null {
  const { status, body } = (error ?? {}) as { status?: unknown; body?: { detail?: unknown } | null }
  const detail = body?.detail
  if (detail && typeof detail === "object") {
    const { code, max_bytes: maxBytes, allowed } = detail as { code?: unknown; max_bytes?: unknown; allowed?: unknown }
    if (code === "file_too_large") {
      return { kind: "too_large", maxBytes: typeof maxBytes === "number" && maxBytes > 0 ? maxBytes : null }
    }
    if (code === "unsupported_media_type") {
      return {
        kind: "type",
        allowed: Array.isArray(allowed) ? allowed.filter((value): value is string => typeof value === "string") : [],
      }
    }
    if (code === "empty_file") return { kind: "empty" }
  }
  if (status === 413) return { kind: "too_large", maxBytes: null }
  return null
}

/** 10485760 → "10MB"；不是整數 MB 時留一位小數。數字與單位之間不加空白（DESIGN 文案規則）。 */
export function formatBytes(bytes: number): string {
  const trim = (value: number) => String(Math.round(value * 10) / 10)
  if (bytes >= 1024 * 1024) return `${trim(bytes / (1024 * 1024))}MB`
  if (bytes >= 1024) return `${trim(bytes / 1024)}KB`
  return `${bytes}B`
}

const MIME_LABELS: Record<string, string> = {
  "image/jpeg": "JPEG",
  "image/png": "PNG",
  "image/webp": "WebP",
  "image/gif": "GIF",
  "application/pdf": "PDF",
  "text/csv": "CSV",
}

/** "image/jpeg" → "JPEG"；不認得的用子類型大寫。 */
export function mimeLabel(mime: string): string {
  return MIME_LABELS[mime] ?? (mime.split("/").pop() ?? mime).toUpperCase()
}
