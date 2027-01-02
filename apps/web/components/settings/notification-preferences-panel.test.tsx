import { fireEvent, render, screen, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { NotificationPreferencesResponse } from "@/lib/api/notification-preferences"
import enMessages from "@/messages/en.json"

import { NotificationPreferencesPanel } from "./notification-preferences-panel"

const mocks = vi.hoisted(() => ({
  query: {
    data: undefined as unknown,
    error: null as unknown,
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  },
  updateMutate: vi.fn(),
  resetMutate: vi.fn(),
}))

const channelStatus = vi.hoisted(() => ({ serverHas: vi.fn<() => boolean | undefined>(() => true) }))
vi.mock("@/components/settings/use-channel-status", () => ({
  useServerHasExternalChannels: channelStatus.serverHas,
}))
vi.mock("@/lib/hooks/use-notification-preferences", () => ({
  useNotificationPreferences: () => mocks.query,
  useUpdateNotificationPreferences: () => ({
    mutate: mocks.updateMutate,
    isPending: false,
  }),
  useResetNotificationPreferences: () => ({
    mutate: mocks.resetMutate,
    isPending: false,
  }),
}))

const t = enMessages.settings.notificationPreferences

const CHANNELS = ["in_app", "email", "line", "telegram", "web_push"] as const

const TYPES = [
  { key: "low_stock", group: "items", locked: false },
  { key: "running_out", group: "items", locked: false },
  { key: "expiring_soon", group: "items", locked: false },
  { key: "expired", group: "items", locked: false },
  { key: "loan_open", group: "collab", locked: false },
  { key: "loan_overdue", group: "collab", locked: false },
  { key: "loan_returned", group: "collab", locked: false },
  { key: "transfer.request", group: "collab", locked: false },
  { key: "transfer.accepted", group: "collab", locked: false },
  { key: "group_invite", group: "collab", locked: true },
  { key: "report_ready", group: "system", locked: false },
  { key: "system", group: "system", locked: true },
] as const

/** 與後端預設一致：全開，唯 expired／expiring_soon 的外送管道預設關。 */
function snapshot(
  overrides: Partial<NotificationPreferencesResponse> = {},
): NotificationPreferencesResponse {
  const matrix = Object.fromEntries(
    TYPES.map((type) => [
      type.key,
      Object.fromEntries(
        CHANNELS.map((channel) => [
          channel,
          !(
            (type.key === "expired" || type.key === "expiring_soon") &&
            ["email", "line", "telegram"].includes(channel)
          ),
        ]),
      ),
    ]),
  )
  return {
    types: TYPES.map((type) => ({ ...type })),
    channels: [...CHANNELS],
    matrix,
    has_custom: false,
    channel_availability: {
      in_app: true,
      email: true,
      line: false,
      telegram: false,
      web_push: false,
    },
    ...overrides,
  }
}

function setQuery(overrides: Partial<typeof mocks.query> = {}) {
  mocks.query.data = snapshot()
  mocks.query.isPending = false
  mocks.query.isError = false
  Object.assign(mocks.query, overrides)
}

function renderPanel() {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <NotificationPreferencesPanel />
    </NextIntlClientProvider>,
  )
}

describe("NotificationPreferencesPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setQuery()
  })

  it("shows one matrix for tablet and desktop and one list for phones, without cards", () => {
    renderPanel()

    const matrix = screen.getByTestId("preferences-matrix")
    for (const group of [t.groups.items, t.groups.collab, t.groups.system]) {
      expect(within(matrix).getByText(group)).toBeInTheDocument()
    }
    expect(within(matrix).getAllByRole("row")).toHaveLength(1 + 3 + TYPES.length)
    const list = screen.getByTestId("preferences-list")
    expect(within(list).getAllByRole("group")).toHaveLength(TYPES.length)
  })

  it("only offers the channels this account can receive on, and links to the rest once", () => {
    renderPanel()

    const matrix = screen.getByTestId("preferences-matrix")
    const headers = [...matrix.querySelectorAll("thead th")].map((node) => node.textContent)
    expect(headers).toEqual([t.typeColumn, t.channelLabels.in_app, t.channelLabels.email])
    expect(screen.queryByText(t.channelLabels.line)).not.toBeInTheDocument()
    const links = screen.getAllByRole("link")
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute("href", "/settings/channels")
    expect(links[0]).toHaveTextContent(t.moreChannelsLink)
  })

  it("does not mention other channels when the server has none set up (the default home setup)", () => {
    channelStatus.serverHas.mockReturnValue(false)
    renderPanel()

    expect(screen.queryByRole("link")).not.toBeInTheDocument()
    expect(screen.queryByText(t.moreChannels, { exact: false })).not.toBeInTheDocument()
    channelStatus.serverHas.mockReturnValue(true)
  })

  it("omits the channels sentence when every channel is available", () => {
    setQuery({
      data: snapshot({
        channel_availability: { in_app: true, email: true, line: true, telegram: true, web_push: true },
      }),
    })
    renderPanel()

    expect(screen.queryByRole("link")).not.toBeInTheDocument()
    expect(screen.getByTestId("preferences-matrix").querySelectorAll("thead th")).toHaveLength(6)
  })

  it("toggles a cell and calls the update mutation with the cell payload", () => {
    renderPanel()

    const name = `${t.typeLabels.low_stock}: ${t.channelLabels.email}`
    const toggle = within(screen.getByTestId("preferences-matrix")).getByRole("switch", { name })
    expect(toggle).toBeChecked()
    fireEvent.click(toggle)

    expect(mocks.updateMutate).toHaveBeenCalledWith([{ type: "low_stock", channel: "email", enabled: false }])
  })

  it("disables locked rows and says so in text", () => {
    renderPanel()

    const matrix = screen.getByTestId("preferences-matrix")
    const name = `${t.typeLabels.system}: ${t.channelLabels.in_app}`
    expect(within(matrix).getByRole("switch", { name })).toBeDisabled()
    expect(within(matrix).getAllByText(t.locked)).toHaveLength(2)
  })

  it("hides the reset button until something was customised, then confirms by name", () => {
    renderPanel()
    expect(screen.queryByRole("button", { name: t.reset })).not.toBeInTheDocument()

    setQuery({ data: snapshot({ has_custom: true }) })
    renderPanel()
    fireEvent.click(screen.getByRole("button", { name: t.reset }))
    expect(screen.getByRole("alertdialog", { name: t.resetTitle })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: t.resetConfirm }))
    expect(mocks.resetMutate).toHaveBeenCalledTimes(1)
  })

  it("shows a skeleton while loading and a retry when loading fails", () => {
    setQuery({ data: undefined, isPending: true })
    renderPanel()
    expect(screen.getByRole("status")).toHaveTextContent(enMessages.state.loading)

    setQuery({ data: undefined, isError: true, error: new Error("x") })
    renderPanel()
    expect(screen.getByRole("alert")).toHaveTextContent(t.loadError)
    fireEvent.click(screen.getByRole("button", { name: enMessages.state.retry }))
    expect(mocks.query.refetch).toHaveBeenCalledTimes(1)
  })
})
