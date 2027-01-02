import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, expect, it, vi } from "vitest"

import messages from "@/messages/zh-TW.json"

import { VoucherForm } from "./voucher-form"

const api = vi.hoisted(() => ({
  createVoucher: vi.fn(), updateVoucher: vi.fn(), readVoucherImage: vi.fn(), listVouchers: vi.fn(), getVoucher: vi.fn(),
}))
const replace = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api/vouchers", () => api)
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "token" }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, back: vi.fn() }) }))
vi.mock("@/lib/hooks/use-groups", () => ({ useGroups: () => ({ data: [{ id: "g1", name: "我們家", my_role: "editor" }] }) }))
vi.mock("@/lib/hooks/use-item-audience", () => ({
  useItemAudience: (_a: unknown, _b: unknown, chosen: string | null | undefined) => ({
    household: chosen === undefined ? "g1" : chosen, canShare: true,
  }),
}))
vi.mock("@/components/items/image-upload", () => ({
  ImageUpload: ({ onChange }: { onChange: (id: string | null) => void }) => (
    <><button type="button" onClick={() => onChange("img1")}>放圖</button>
      <button type="button" onClick={() => onChange("img2")}>換圖</button></>
  ),
}))

const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <NextIntlClientProvider locale="zh-TW" messages={messages} timeZone="Asia/Taipei"><VoucherForm /></NextIntlClientProvider>
  </QueryClientProvider>,
)

beforeEach(() => {
  vi.clearAllMocks()
  api.listVouchers.mockResolvedValue([])
  api.createVoucher.mockResolvedValue({ id: "v1" })
})

it("fills in the codes from a screenshot and keeps typed ones when the picture changes", async () => {
  const user = userEvent.setup()
  api.readVoucherImage.mockResolvedValueOnce([{ value: "711A", format: "code39" }, { value: "998", format: "code128" }])
  api.readVoucherImage.mockResolvedValueOnce([{ value: "NEW", format: "qrcode" }])
  show()
  await user.click(screen.getByText("放圖"))
  expect(await screen.findByText(/讀到2個條碼/)).toBeInTheDocument()
  expect(screen.getByLabelText("號碼1")).toHaveValue("711A")
  await user.click(screen.getByRole("button", { name: "加一個號碼" }))
  await user.type(screen.getByLabelText("號碼3"), "MINE")
  await user.click(screen.getByText("換圖"))
  await waitFor(() => expect(screen.getByLabelText("號碼2")).toHaveValue("NEW"))
  expect(screen.getByLabelText("號碼1")).toHaveValue("MINE")
  expect(screen.queryByLabelText("號碼3")).not.toBeInTheDocument()

  await user.type(screen.getByLabelText("名稱"), "咖啡券")
  await user.click(screen.getByRole("button", { name: "儲存" }))
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/vouchers/v1"))
  expect(api.createVoucher.mock.calls[0]![0]).toMatchObject({
    name: "咖啡券", image_id: "img2", uses_total: 1, remind_days: 7, expires_on: null, household_id: "g1",
    codes: [{ value: "MINE", format: "code128" }, { value: "NEW", format: "qrcode" }],
  })
})

it.each([["none", []], ["failed", new Error("x")]])("still saves when no code can be read (%s)", async (_name, result) => {
  const user = userEvent.setup()
  if (Array.isArray(result)) api.readVoucherImage.mockResolvedValue(result)
  else api.readVoucherImage.mockRejectedValue(result)
  show()
  await user.click(screen.getByText("放圖"))
  expect(await screen.findByText(/自己輸入號碼/)).toBeInTheDocument()
  await user.type(screen.getByLabelText("名稱"), "紙本禮券")
  await user.click(screen.getByRole("button", { name: "儲存" }))
  await waitFor(() => expect(api.createVoucher).toHaveBeenCalled())
  expect(api.createVoucher.mock.calls[0]![0]).toMatchObject({ image_id: "img1", codes: [] })
})

it("asks for a name and keeps everything typed after a failed save", async () => {
  const user = userEvent.setup()
  show()
  await user.click(screen.getByRole("button", { name: "儲存" }))
  expect(api.createVoucher).not.toHaveBeenCalled()
  expect(screen.getAllByText("請輸入名稱。").length).toBeGreaterThan(0)
  api.createVoucher.mockRejectedValueOnce(new Error("x"))
  await user.type(screen.getByLabelText("名稱"), "會員卡")
  await user.click(screen.getByRole("button", { name: "儲存" }))
  expect(await screen.findByText("無法儲存票券，請再試一次。")).toBeInTheDocument()
  expect(screen.getByLabelText("名稱")).toHaveValue("會員卡")
  expect(screen.getByRole("button", { name: "儲存" })).toBeEnabled()
})
