import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NextIntlClientProvider } from "next-intl"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"

import { ApiError, NetworkError } from "@/lib/api/client"
import messages from "@/messages/zh-TW.json"

import { BlockEmpty, BlockError, BlockLoading, QueryBlock } from "./block-state"
import { ErrorSummary } from "./error-summary"
import { ListRow, RowList } from "./list-row"

const wrap = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="zh-TW" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  )

type Query = Parameters<typeof QueryBlock<string[]>>[0]["query"]
const query = (partial: Partial<Query>): Query => ({
  data: undefined,
  error: null,
  isPending: false,
  isError: false,
  isFetching: false,
  refetch: vi.fn(),
  ...partial,
} as Query)

describe("block states", () => {
  it("announces loading without showing text", () => {
    wrap(<BlockLoading />)
    expect(screen.getByRole("status")).toHaveTextContent(messages.state.loading)
  })

  it("shows an error as an alert with the single retry wording", async () => {
    const onRetry = vi.fn()
    wrap(<BlockError error={new NetworkError(null)} onRetry={onRetry} />)
    expect(screen.getByRole("alert")).toHaveTextContent(messages.errors.network)
    await userEvent.click(screen.getByRole("button", { name: messages.state.retry }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it("keeps empty and error visually and semantically distinct", () => {
    wrap(
      <>
        <BlockEmpty>還沒有物品。</BlockEmpty>
        <BlockError />
      </>,
    )
    expect(screen.getByText("還沒有物品。").closest('[role="alert"]')).toBeNull()
    expect(screen.getByRole("alert")).toHaveTextContent(messages.state.loadFailed)
  })
})

describe("QueryBlock", () => {
  const children = (rows: string[]) => <ul>{rows.map((row) => <li key={row}>{row}</li>)}</ul>

  it("renders loading, then data", () => {
    const view = wrap(<QueryBlock query={query({ isPending: true })}>{children}</QueryBlock>)
    expect(screen.getByRole("status")).toBeInTheDocument()
    view.unmount()
    wrap(<QueryBlock query={query({ data: ["衛生紙"] })}>{children}</QueryBlock>)
    expect(screen.getByText("衛生紙")).toBeInTheDocument()
  })

  it("renders the empty state only for a successful empty result", () => {
    wrap(
      <QueryBlock query={query({ data: [] })} isEmpty={(rows) => rows.length === 0} empty="還沒有物品。">
        {children}
      </QueryBlock>,
    )
    expect(screen.getByText("還沒有物品。")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("renders an error with retry when there is no data", async () => {
    const refetch = vi.fn()
    wrap(
      <QueryBlock
        query={query({ isError: true, error: new ApiError(500, null), refetch })}
        isEmpty={(rows) => rows.length === 0}
        empty="還沒有物品。"
      >
        {children}
      </QueryBlock>,
    )
    expect(screen.queryByText("還沒有物品。")).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: messages.state.retry }))
    expect(refetch).toHaveBeenCalledOnce()
  })

  it("keeps showing data when a background refresh fails", () => {
    wrap(
      <QueryBlock query={query({ data: ["衛生紙"], isError: true, error: new NetworkError(null) })}>
        {children}
      </QueryBlock>,
    )
    expect(screen.getByText("衛生紙")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
  })
})

describe("ErrorSummary", () => {
  it("lists errors, takes focus and links to the fields", async () => {
    wrap(
      <>
        <ErrorSummary errors={[{ label: "數量", message: "請輸入整數。", fieldId: "quantity" }]} />
        <input id="quantity" aria-label="數量" />
      </>,
    )
    const summary = screen.getByRole("alert")
    expect(summary).toHaveFocus()
    await userEvent.click(screen.getByRole("link", { name: "數量：請輸入整數。" }))
    expect(screen.getByLabelText("數量")).toHaveFocus()
  })

  it("renders nothing without errors", () => {
    const { container } = wrap(<ErrorSummary errors={[]} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe("ListRow", () => {
  it("links the row body and keeps actions outside the link", () => {
    wrap(
      <RowList aria-label="物品">
        <ListRow href="/items/1" title="衛生紙" subtitle="客廳" value="12" actions={<button type="button">編輯</button>} />
      </RowList>,
    )
    const link = screen.getByRole("link", { name: /衛生紙/ })
    expect(link).toHaveTextContent("客廳")
    expect(link).not.toContainElement(screen.getByRole("button", { name: "編輯" }))
    expect(screen.getByRole("list", { name: "物品" })).toBeInTheDocument()
  })
})
