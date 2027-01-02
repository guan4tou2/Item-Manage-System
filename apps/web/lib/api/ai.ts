import { apiFetch } from "./client"

export interface AiSuggestResponse {
  name: string
  description: string | null
  category_suggestion: string | null
  tag_suggestions: string[]
  /** 由包裝上印的日期換算；讀不到或有兩種讀法時為 null。 */
  expiry_date?: string | null
}

export async function suggestFromImage(
  imageId: string,
  accessToken: string | null,
  hint?: string,
): Promise<AiSuggestResponse> {
  const res = await apiFetch("/ai/suggest-from-image", {
    method: "POST",
    accessToken,
    body: JSON.stringify({ image_id: imageId, hint: hint ?? undefined }),
  })
  return res.json()
}
