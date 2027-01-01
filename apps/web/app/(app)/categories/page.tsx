import { redirect } from "next/navigation"

/** 分類與標籤只有一個地方：`/settings/taxonomy`。舊網址與書籤導過去。 */
export default function CategoriesPage() {
  redirect("/settings/taxonomy")
}
