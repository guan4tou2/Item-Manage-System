import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import { locationNodeFixture } from "@/lib/api/fixtures"
import type { LocationTreeNode } from "@/lib/api/locations"
import zh from "@/messages/zh-TW.json"

import { RoomPhoto } from "./room-photo"

const t = zh.locations.photo
const REGION = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }
const mocks = vi.hoisted(() => ({
  detect: vi.fn(),
  apply: vi.fn(),
  upload: vi.fn(),
  push: vi.fn(),
  refetch: vi.fn(),
  tree: [] as unknown[],
  readonly: false,
  ai: { enabled: true as boolean | undefined, isPending: false, provider: "Cloudflare Workers AI" as string | null },
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }), usePathname: () => "/locations/from-photo" }))
vi.mock("@/lib/api/room-photo", () => ({ detectRoomPhoto: mocks.detect, applyRoomPhoto: mocks.apply }))
vi.mock("@/lib/api/images", () => ({ uploadImage: mocks.upload }))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "jwt" }))
vi.mock("@/lib/auth/use-readonly", () => ({ useReadOnly: () => mocks.readonly }))
vi.mock("@/components/ai/use-ai-status", () => ({ useAiStatus: () => mocks.ai }))
vi.mock("@/lib/hooks/use-locations", () => ({
  useLocationTree: () => ({ data: mocks.tree, refetch: mocks.refetch }),
}))
vi.mock("@/lib/hooks/use-household-sharing", () => ({
  useHouseholdSharing: () => ({ me: "me", writable: [{ id: "home", name: "我們家" }], defaultShare: "home" }),
}))
vi.mock("@/components/common/auth-image", async () => {
  const { useEffect } = await import("react")
  return {
    AuthImage: ({ alt, onLoad }: { alt: string; onLoad: () => void }) => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      useEffect(() => onLoad(), [])
      return <span>{alt}</span>
    },
  }
})
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const kitchen = (): LocationTreeNode => ({
  ...locationNodeFixture({ id: 7, name: "廚房", path: "廚房", parent_id: null }),
  floor_plan_image_id: "old",
  children: [locationNodeFixture({ id: 8, name: "冰箱", path: "廚房 / 冰箱", parent_id: 7 })],
})

const open = (roomId: number | null = null) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="zh-TW" messages={zh}>
        <RoomPhoto initialRoomId={roomId} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  )
const pickFile = () =>
  fireEvent.change(screen.getByTestId("room-photo-file"), {
    target: { files: [new File(["x"], "room.jpg", { type: "image/jpeg" })] },
  })
const photo = async (button = t.choose) => {
  await userEvent.click(screen.getByRole("button", { name: button }))
  pickFile()
  await screen.findByText(t.imageAlt)
}
const nameOf = (number: number) => screen.getByLabelText(t.placeName.replace("{number}", String(number)))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.tree = []
  mocks.readonly = false
  mocks.ai = { enabled: true, isPending: false, provider: "Cloudflare Workers AI" }
  mocks.upload.mockResolvedValue({ id: "img" })
  mocks.detect.mockResolvedValue({
    room: "廚房",
    places: [{ name: "冰箱", plan_region: REGION }, { name: "抽屜", plan_region: null }],
  })
  mocks.apply.mockResolvedValue({ location_id: 7, name: "廚房", created: 2, updated: 0 })
})

describe("拍照建立房間", () => {
  it("選照片前就說明照片會傳到哪裡", () => {
    open()
    expect(screen.getByText(/Cloudflare Workers AI/)).toBeInTheDocument()
    expect(mocks.upload).not.toHaveBeenCalled()
  })

  it("辨識後可以改名稱，再一次建立，沒有框的也會建立", async () => {
    open()
    await photo()
    await waitFor(() => expect(screen.getByLabelText(t.roomName)).toHaveValue("廚房"))
    await userEvent.clear(nameOf(1))
    await userEvent.type(nameOf(1), "大冰箱{Enter}")
    expect(mocks.apply).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: t.saveNew }))
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/locations/7/plan"))
    expect(mocks.apply.mock.calls[0]?.[0]).toEqual({
      image_id: "img", name: "廚房", household_id: "home",
      places: [{ name: "大冰箱", plan_region: REGION }, { name: "抽屜", plan_region: null }],
    })
  })

  it("自己標示時不呼叫 AI", async () => {
    open()
    await photo(t.chooseManual)
    expect(mocks.detect).not.toHaveBeenCalled()
    expect(screen.getByText(t.noPlaces)).toBeInTheDocument()
  })

  it("沒有設定 AI 時只留手動的路", async () => {
    mocks.ai = { enabled: false, isPending: false, provider: null }
    open()
    expect(screen.getByText(t.noAi)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: t.chooseManual })).toBeNull()
    await photo(t.chooseOnly)
    expect(mocks.detect).not.toHaveBeenCalled()
  })

  it.each([
    [new ApiError(502, {}), t.detectFailed],
    [new ApiError(429, {}), t.quota],
  ])("辨識失敗時照片還在，可以重試或自己新增", async (error, message) => {
    mocks.detect.mockRejectedValueOnce(error)
    open()
    await photo()
    expect(await screen.findByRole("alert")).toHaveTextContent(message)
    await userEvent.click(screen.getByRole("button", { name: t.addPlace }))
    await userEvent.type(nameOf(1), "抽屜")
    await userEvent.click(screen.getByRole("button", { name: t.detectAgain }))
    // 自己加的留著，同名的不重複
    await waitFor(() => expect(nameOf(2)).toHaveValue("冰箱"))
    expect(nameOf(1)).toHaveValue("抽屜")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("空白或重複的名稱在送出時指出來，並把焦點移過去", async () => {
    mocks.detect.mockResolvedValue({ room: null, places: [{ name: "冰箱" }, { name: "冰箱 " }] })
    open()
    await photo()
    await waitFor(() => expect(nameOf(2)).toBeInTheDocument())
    await userEvent.click(screen.getByRole("button", { name: t.saveNew }))
    expect(screen.getByText(t.nameRequired)).toBeInTheDocument()
    expect(screen.getByLabelText(t.roomName)).toHaveFocus()
    await userEvent.type(screen.getByLabelText(t.roomName), "客廳")
    await userEvent.click(screen.getByRole("button", { name: t.saveNew }))
    expect(screen.getByText(t.placeNameDuplicate)).toBeInTheDocument()
    await waitFor(() => expect(nameOf(2)).toHaveFocus())
    expect(mocks.apply).not.toHaveBeenCalled()
  })

  it("沒有框的位置可以只用鍵盤標示", async () => {
    open()
    await photo()
    await waitFor(() => expect(nameOf(2)).toBeInTheDocument())
    await userEvent.click(screen.getByRole("button", { name: t.markLabel.replace("{name}", "抽屜") }))
    const box = screen.getByRole("button", { name: "正在標示2，抽屜" })
    await waitFor(() => expect(box).toHaveFocus())
    await userEvent.keyboard("{ArrowRight}{Shift>}{ArrowDown}{/Shift}")
    await userEvent.click(screen.getByRole("button", { name: t.markingDone }))
    await userEvent.click(screen.getByRole("button", { name: t.saveNew }))
    await waitFor(() => expect(mocks.apply).toHaveBeenCalled())
    expect(mocks.apply.mock.calls[0]?.[0].places[1].plan_region).toEqual({ x: 0.36, y: 0.35, w: 0.3, h: 0.31 })
  })

  it("拖曳重畫框；只點一下不會改掉原本的框", async () => {
    open()
    await photo()
    await waitFor(() => expect(nameOf(1)).toBeInTheDocument())
    const canvas = screen.getByTestId("room-photo-canvas")
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect
    const remark = t.remarkLabel.replace("{name}", "冰箱")
    const dragTo = (x: number, y: number) => {
      fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 50, clientY: 50 })
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: x, clientY: y })
      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: x, clientY: y })
    }
    dragTo(90, 90) // 沒有在標示：手指滑過照片不會改任何框
    await userEvent.click(screen.getByRole("button", { name: remark }))
    dragTo(50, 50)
    expect(screen.getByRole("button", { name: t.markingDone })).toBeInTheDocument()
    dragTo(80, 90)
    expect(screen.queryByRole("button", { name: t.markingDone })).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: t.saveNew }))
    await waitFor(() => expect(mocks.apply).toHaveBeenCalled())
    expect(mocks.apply.mock.calls[0]?.[0].places[0].plan_region).toEqual({ x: 0.5, y: 0.5, w: 0.3, h: 0.4 })
  })

  it("已經有同名的房間時可以加進去，並標出沿用的位置", async () => {
    mocks.tree = [kitchen()]
    open()
    await photo()
    await userEvent.click(await screen.findByRole("button", { name: "加到現有的「廚房」" }))
    expect(screen.getByText(t.replacesPlan)).toBeInTheDocument()
    const rows = screen.getAllByRole("listitem")
    expect(within(rows[0]!).getByText(t.placeReused)).toBeInTheDocument()
    expect(within(rows[1]!).queryByText(t.placeReused)).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "儲存到「廚房」" }))
    await waitFor(() => expect(mocks.apply).toHaveBeenCalled())
    const body = mocks.apply.mock.calls[0]?.[0]
    expect(body.location_id).toBe(7)
    expect(body).not.toHaveProperty("name")
    expect(body).not.toHaveProperty("household_id")
  })

  it("從平面圖頁進來時直接加到那個位置", async () => {
    mocks.tree = [kitchen()]
    open(7)
    await photo()
    expect(await screen.findByText("加到「廚房」")).toBeInTheDocument()
  })

  it("建立時才發現同名：留住內容並說明原因", async () => {
    mocks.apply.mockRejectedValueOnce(new ApiError(409, { detail: { code: "duplicate_name", name: "廚房" } }))
    open()
    await photo()
    await waitFor(() => expect(nameOf(1)).toBeInTheDocument())
    await userEvent.click(screen.getByRole("button", { name: t.saveNew }))
    expect(await screen.findByText(t.duplicateRoom.replace("{name}", "廚房"))).toBeInTheDocument()
    expect(nameOf(1)).toHaveValue("冰箱")
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it("只能查看的人看不到上傳", () => {
    mocks.readonly = true
    open()
    expect(screen.getByText(t.readOnly)).toBeInTheDocument()
    expect(screen.queryByRole("button")).toBeNull()
  })
})
