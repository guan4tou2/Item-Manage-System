import { RoomPhoto } from "@/components/locations/room-photo"

export default async function RoomPhotoPage({ searchParams }: { searchParams: Promise<{ room?: string }> }) {
  const room = Number((await searchParams).room)
  return <RoomPhoto initialRoomId={Number.isInteger(room) && room > 0 ? room : null} />
}
