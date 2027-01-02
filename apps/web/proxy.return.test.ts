import { NextRequest } from "next/server"
import { describe, expect, it } from "vitest"

import { proxy } from "./proxy"

const signedIn = { headers: { cookie: "ims_token=1" } }
const location = (request: NextRequest) => proxy(request).headers.get("location")

describe("return path after sign-in", () => {
  it("sends a signed-out visitor to login with the page they wanted", () => {
    expect(location(new NextRequest("http://localhost/items/42/edit?tab=batches"))).toBe(
      "http://localhost/login?next=%2Fitems%2F42%2Fedit%3Ftab%3Dbatches",
    )
  })

  it("does not copy the original query onto the login URL", () => {
    const url = new URL(location(new NextRequest("http://localhost/items?q=a&next=https://evil.example.net"))!)
    expect([...url.searchParams.keys()]).toEqual(["next"])
    expect(url.searchParams.get("next")).toBe("/items?q=a&next=https://evil.example.net")
    expect(url.origin).toBe("http://localhost")
  })

  it("takes a signed-in visitor on the login page to a safe next", () => {
    expect(location(new NextRequest("http://localhost/login?next=%2Fitems%2F42", signedIn))).toBe(
      "http://localhost/items/42",
    )
  })

  it.each([
    "https%3A%2F%2Fevil.example.net",
    "%2F%2Fevil.example.net",
    "%2F%5Cevil.example.net",
    "%5C%5Cevil.example.net",
    "javascript%3Aalert(1)",
    "evil.example.net",
    "%2Flogin",
    "%2F%09%2Fevil.example.net",
  ])("ignores the unsafe next %s and stays on this origin", (next) => {
    expect(location(new NextRequest(`http://localhost/login?next=${next}`, signedIn))).toBe(
      "http://localhost/dashboard",
    )
  })
})
