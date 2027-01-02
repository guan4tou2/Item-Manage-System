import { getRequestConfig } from "next-intl/server"
import { cookies, headers } from "next/headers"

import { normalizeLocale } from "./config"

export default getRequestConfig(async () => {
  const cookieStore = await cookies()
  const headerStore = await headers()

  const cookieLocale = cookieStore.get("ims_locale")?.value
  const acceptLang = headerStore.get("accept-language") ?? ""
  const locale = normalizeLocale(cookieLocale ?? acceptLang)

  const messages = (await import(`../../messages/${locale}.json`)).default

  // 使用範圍在臺灣：所有日期時間一律以臺北時區呈現。不指定時 next-intl 會用伺服器
  // 時區（容器內是 UTC），`useFormatter` 顯示的時間會差 8 小時、日期在凌晨會少一天。
  return { locale, messages, timeZone: "Asia/Taipei" }
})
