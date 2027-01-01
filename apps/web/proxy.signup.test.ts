import { NextRequest } from "next/server"
import { expect, it } from "vitest"

import { config, proxy } from "./proxy"

it("allows signed-out visitors to register", () => {
  expect(config.matcher).toContain("/signup")
  const response = proxy(new NextRequest("http://localhost/signup"))
  expect(response.headers.get("location")).toBeNull()
  expect(response.headers.get("x-middleware-next")).toBe("1")
})

it("redirects signed-in visitors from registration to the dashboard", () => {
  const request = new NextRequest("http://localhost/signup", {
    headers: { cookie: "ims_token=1" },
  })
  expect(proxy(request).headers.get("location")).toBe("http://localhost/dashboard")
})

it("sends signed-out visitors away from every signed-in area, reports included", () => {
  for (const path of ["/reports", "/reports/42", "/statistics", "/items"]) {
    const response = proxy(new NextRequest(`http://localhost${path}`))
    expect(response.headers.get("location"), path).toContain("/login")
  }
  expect(config.matcher).toContain("/reports/:path*")
})
