import type { paths } from "@ims/api-types"

import { apiFetch } from "./client"

type Json<T> = T extends { content: { "application/json": infer B } } ? B : never

export type RoomPhotoSuggestion = Json<paths["/api/ai/room-photo"]["post"]["responses"]["200"]>
export type RoomPhotoApply =
  paths["/api/locations/from-photo"]["post"]["requestBody"]["content"]["application/json"]
export type RoomPhotoResult = Json<paths["/api/locations/from-photo"]["post"]["responses"]["201"]>

/** 從照片列出收納位置；只是建議，不會建立任何位置。 */
export async function detectRoomPhoto(imageId: string, accessToken: string | null): Promise<RoomPhotoSuggestion> {
  const res = await apiFetch("/ai/room-photo", {
    method: "POST",
    body: JSON.stringify({ image_id: imageId }),
    accessToken,
  })
  return (await res.json()) as RoomPhotoSuggestion
}

/** 一次建立（或更新）房間與照片上的位置；全部成功或全部不寫。 */
export async function applyRoomPhoto(body: RoomPhotoApply, accessToken: string | null): Promise<RoomPhotoResult> {
  const res = await apiFetch("/locations/from-photo", {
    method: "POST",
    body: JSON.stringify(body),
    accessToken,
  })
  return (await res.json()) as RoomPhotoResult
}
