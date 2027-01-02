import { NextResponse, type NextRequest } from "next/server"

import { safeReturnPath } from "@/lib/auth/return-path"

const PROTECTED_PREFIXES = [
  "/dashboard",
  "/home",
  "/shopping",
  "/items",
  "/stocktakes",
  "/lists",
  "/settings",
  "/categories",
  "/locations",
  "/scan",
  "/statistics",
  "/reports",
  "/notifications",
  "/collaboration",
]
const AUTH_ONLY_PATHS = ["/login", "/signup"]
const COOKIE_NAME = "ims_token"

function hasToken(req: NextRequest): boolean {
  const value = req.cookies.get(COOKIE_NAME)?.value
  return Boolean(value)
}

function isProtected(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl
  const loggedIn = hasToken(req)

  if (isProtected(pathname) && !loggedIn) {
    // 登入後回到原本要去的頁面；只帶站內相對路徑
    const returnTo = safeReturnPath(pathname + req.nextUrl.search)
    const url = req.nextUrl.clone()
    url.pathname = "/login"
    url.search = ""
    if (returnTo) url.searchParams.set("next", returnTo)
    return NextResponse.redirect(url)
  }

  if (pathname === "/" && loggedIn) {
    const url = req.nextUrl.clone()
    url.pathname = "/dashboard"
    return NextResponse.redirect(url)
  }

  if (AUTH_ONLY_PATHS.includes(pathname) && loggedIn) {
    // 已登入又開到登入頁（例如另一個分頁已登入）：有安全的 next 就直接過去
    const returnTo = safeReturnPath(req.nextUrl.searchParams.get("next"))
    return NextResponse.redirect(new URL(returnTo ?? "/dashboard", req.nextUrl.origin))
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    "/",
    "/login",
    "/signup",
    "/dashboard/:path*",
    "/home/:path*",
    "/shopping/:path*",
    "/items/:path*",
    "/stocktakes/:path*",
    "/lists/:path*",
    "/settings/:path*",
    "/categories/:path*",
    "/locations/:path*",
    "/scan/:path*",
    "/statistics/:path*",
    "/reports/:path*",
    "/notifications/:path*",
    "/collaboration/:path*",
  ],
}
