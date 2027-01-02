import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api/client"
import type { Voucher } from "@/lib/api/vouchers"
import messages from "@/messages/zh-TW.json"

import { VoucherDetail } from "./voucher-detail"

const api = vi.hoisted(() => ({ changeVoucherUses: vi.fn(), deleteVoucher: vi.fn() }))
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/lib/api/vouchers", async (original) => ({ ...(await original<object>()), ...api }))
vi.mock("@/lib/auth/use-auth", () => ({ useAccessToken: () => "token" }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }))
vi.mock("@/lib/hooks/use-groups", () => ({ useGroups: () => ({ data: [] }) }))

const voucher: Voucher = {
  id: "v1", owner_id: "u2", owner_username: "媽媽", household_id: "g1", name: "咖啡券", store: "超商",
  codes: [{ value: "711A0012345", format: "code39" }, { value: "中文", format: "code128" }], image_id: null, note: null,
  expires_on: "2027-01-05", days_left: 3, remind_days: 7, uses_total: 1, uses_count: 0, last_used_at: null, last_used_by: null,
  status: "active", can_edit: true, can_delete: false, created_at: "2027-01-01T00:00:00Z", updated_at: "2027-01-01T00:00:00Z",
}
const show = (change: Partial<Voucher> = {}) => render(
  <QueryClientProvider client={new QueryClient()}>
    <NextIntlClientProvider locale="zh-TW" messages={messages} timeZone="Asia/Taipei">
      <VoucherDetail voucher={{ ...voucher, ...change }} />
    </NextIntlClientProvider>
  </QueryClientProvider>,
)
beforeEach(() => vi.clearAllMocks())

it("draws a barcode, and falls back to the number when it cannot be drawn", async () => {
  show()
  expect((await screen.findByRole("img", { name: "條碼，號碼711A0012345" })).querySelector("svg")).not.toBeNull()
  expect(await screen.findByText(/這個號碼畫不出條碼/)).toBeInTheDocument()
  expect(screen.getByText("中文")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "刪除" })).not.toBeInTheDocument()
})

it("marks it used and lets the person undo", async () => {
  api.changeVoucherUses.mockResolvedValue({ ...voucher, uses_count: 1, status: "used" })
  show()
  await userEvent.click(screen.getByRole("button", { name: "標示為已使用" }))
  expect(api.changeVoucherUses).toHaveBeenCalledWith("v1", "use", 0, "token")
  await waitFor(() => expect(toast).toHaveBeenCalled())
  toast.mock.calls[0]![1].action.onClick()
  await waitFor(() => expect(api.changeVoucherUses).toHaveBeenLastCalledWith("v1", "unuse", 1, "token"))
})

it("says who already used it", async () => {
  api.changeVoucherUses.mockRejectedValue(
    new ApiError(409, { detail: { code: "voucher_changed", uses_count: 1, by: "爸爸", at: "2027-01-02T04:00:00Z" } }),
  )
  show()
  await userEvent.click(screen.getByRole("button", { name: "標示為已使用" }))
  expect(await screen.findByRole("alert")).toHaveTextContent(/爸爸在.*用過了/)
})

it("shows cards without a use button and keeps viewers read-only", () => {
  const { unmount } = show({ uses_total: null })
  expect(screen.queryByRole("button", { name: "標示為已使用" })).not.toBeInTheDocument()
  unmount()
  show({ can_edit: false })
  expect(screen.queryByRole("button", { name: "標示為已使用" })).not.toBeInTheDocument()
  expect(screen.queryByRole("link", { name: "編輯" })).not.toBeInTheDocument()
})
