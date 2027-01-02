import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"

/**
 * 表單在 hydration 完成前送出時，瀏覽器會用原生方式送出。
 * 沒有 method 的表單預設是 GET，欄位值（含密碼）會進網址、瀏覽紀錄與伺服器記錄。
 * 每個表單都要明確寫 method="post"（或自己的 action）。
 */
const ROOTS = ["app", "components", "features"]

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [path] : []
  })
}

it("every form states its method, so a submit before hydration never puts field values in the URL", () => {
  const offenders: string[] = []
  for (const file of ROOTS.flatMap((root) => sources(join(process.cwd(), root)))) {
    const text = readFileSync(file, "utf8")
    for (const tag of text.match(/<form\b[^>]*>/g) ?? []) {
      if (!/\bmethod=/.test(tag) && !/\baction=/.test(tag)) offenders.push(file)
    }
  }
  expect(offenders).toEqual([])
})
