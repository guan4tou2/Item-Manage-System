import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import enMessages from "@/messages/en.json"
import { ApiError } from "@/lib/api/client"
import { uploadImage } from "@/lib/api/images"

import { ImageUpload } from "./image-upload"

vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "jwt" }))
vi.mock("@/lib/api/images", () => ({ uploadImage: vi.fn() }))
vi.mock("@/components/common/auth-image", () => ({ AuthImage: () => <span data-testid="preview" /> }))

function renderUpload(imageId: string | null = null) {
  const onChange = vi.fn()
  const onStateChange = vi.fn()
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <ImageUpload imageId={imageId} label="Image" onChange={onChange} onStateChange={onStateChange} />
    </NextIntlClientProvider>,
  )
  return { onChange, onStateChange }
}

function pick(file: File) {
  fireEvent.change(screen.getByLabelText("Image"), { target: { files: [file] } })
}

function fileOf(bytes: number, name: string, type: string) {
  const file = new File(["x"], name, { type })
  Object.defineProperty(file, "size", { value: bytes })
  return file
}

// RO-06：超過 10 MB 的照片與 PDF 以前是 413／415、畫面上什麼都沒有，物品照樣存成沒有照片
describe("ImageUpload", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(uploadImage).mockResolvedValue({ id: "img-1" } as never)
  })

  it("states the limit before anything is chosen", () => {
    renderUpload()

    expect(screen.getByText(/up to 10 MB/)).toBeInTheDocument()
  })

  it("refuses a PDF with a message and never sends it", async () => {
    const { onChange, onStateChange } = renderUpload()

    pick(fileOf(2_000, "manual.pdf", "application/pdf"))

    expect(await screen.findByRole("alert")).toHaveTextContent("This file is not an image")
    expect(uploadImage).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
    expect(onStateChange).toHaveBeenLastCalledWith("failed")
  })

  it("refuses an image that is still over 10 MB and tells the form the photo failed", async () => {
    const { onChange, onStateChange } = renderUpload()

    // jsdom 沒有 createImageBitmap，縮圖會略過，等同於縮不下來的檔案
    pick(fileOf(11_700_000, "camera.jpg", "image/jpeg"))

    expect(await screen.findByRole("alert")).toHaveTextContent("This image is over 10 MB")
    expect(uploadImage).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
    expect(onStateChange).toHaveBeenLastCalledWith("failed")
  })

  it("shows the server's refusal and lets the user continue without a photo", async () => {
    vi.mocked(uploadImage).mockRejectedValue(new ApiError(413, { detail: "too large" }))
    const { onChange, onStateChange } = renderUpload()

    pick(fileOf(500_000, "photo.png", "image/png"))

    expect(await screen.findByRole("alert")).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
    expect(onStateChange).toHaveBeenLastCalledWith("failed")

    fireEvent.click(screen.getByRole("button", { name: "Save without a photo" }))

    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(onStateChange).toHaveBeenLastCalledWith("idle")
  })

  // RO-06：伺服器回的是物件，訊息要帶上它說的上限與可接受的格式
  it("shows the size limit the server reports", async () => {
    vi.mocked(uploadImage).mockRejectedValue(
      new ApiError(413, { detail: { code: "file_too_large", max_bytes: 10485760 } }),
    )
    renderUpload()

    pick(fileOf(500_000, "photo.png", "image/png"))

    expect(await screen.findByRole("alert")).toHaveTextContent("This file is over the server's 10MB limit.")
  })

  it("lists the formats the server accepts", async () => {
    vi.mocked(uploadImage).mockRejectedValue(
      new ApiError(415, {
        detail: { code: "unsupported_media_type", received: "image/png", allowed: ["image/jpeg", "image/webp"] },
      }),
    )
    renderUpload()

    pick(fileOf(500_000, "photo.png", "image/png"))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The server does not accept this file type. You can upload JPEG or WebP.",
    )
  })

  it("still explains a 413 that carries no limit (proxy limit)", async () => {
    vi.mocked(uploadImage).mockRejectedValue(new ApiError(413, null))
    renderUpload()

    pick(fileOf(500_000, "photo.png", "image/png"))

    expect(await screen.findByRole("alert")).toHaveTextContent("This file is too large for the server.")
  })

  it("uploads an ordinary photo and reports busy then idle", async () => {
    const { onChange, onStateChange } = renderUpload()

    pick(fileOf(500_000, "photo.jpg", "image/jpeg"))

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("img-1"))
    expect(onStateChange.mock.calls.map(([state]) => state)).toEqual(["busy", "idle"])
  })
})
