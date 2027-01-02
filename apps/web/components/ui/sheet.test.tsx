import { render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { expect, it } from "vitest"

import zh from "@/messages/zh-TW.json"

import { Sheet, SheetContent, SheetDescription, SheetTitle } from "./sheet"

it("names the close button in the interface language when the caller gives no label", () => {
  render(
    <NextIntlClientProvider locale="zh-TW" messages={zh}>
      <Sheet open>
        <SheetContent>
          <SheetTitle>位置</SheetTitle>
          <SheetDescription>選擇位置</SheetDescription>
        </SheetContent>
      </Sheet>
    </NextIntlClientProvider>,
  )
  expect(screen.getByRole("button", { name: zh.a11y.dismissDialog })).toBeInTheDocument()
  expect(screen.queryByText("Close")).toBeNull()
})
