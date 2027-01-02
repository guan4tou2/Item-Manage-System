"use client"

import { Pencil } from "lucide-react"
import { useLocale } from "next-intl"
import { useState } from "react"

import { BackLink } from "@/components/common/back-link"
import { BlockEmpty, BlockError, BlockLoading } from "@/components/common/block-state"
import { ErrorSummary } from "@/components/common/error-summary"
import { ListRow, RowList } from "@/components/common/list-row"
import { showUndoToast } from "@/components/common/undo-toast"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { ApiError, NetworkError, TimeoutError } from "@/lib/api/client"
import { formatDate, formatDateTime, formatRelativeDay } from "@/lib/format/date"

import { Section } from "../section"

const TEXT_TOKENS = [
  ["text-foreground", "foreground"],
  ["text-muted-foreground", "muted-foreground"],
  ["text-primary", "primary"],
  ["text-destructive", "destructive"],
  ["text-warning", "warning"],
  ["text-success", "success"],
] as const

const FILL_TOKENS = [
  ["bg-primary text-primary-foreground", "primary"],
  ["bg-destructive text-destructive-foreground", "destructive"],
  ["bg-warning text-warning-foreground", "warning"],
  ["bg-success text-success-foreground", "success"],
  ["bg-secondary text-secondary-foreground", "secondary"],
  ["bg-muted text-muted-foreground", "muted"],
] as const

const DEMO_ITEMS = ["三號電池", "延長線", "手電筒"] as const
const CHART_TOKENS = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5"] as const

/** WS-1 基礎層：token、區塊狀態、清單列、表單錯誤、確認與復原。 */
export function FoundationSection() {
  const locale = useLocale()
  const [retries, setRetries] = useState(0)
  const [trashed, setTrashed] = useState<string[]>([])
  const [showSummary, setShowSummary] = useState(true)
  return (
    <>
      <Section title="Tokens" description="文字色在 background、card、muted 上都要 ≥ 4.5:1；控制項邊界 ≥ 3:1。">
        <div className="grid w-full gap-4 sm:grid-cols-3">
          {["bg-background", "bg-card", "bg-muted"].map((surface) => (
            <div key={surface} className={`${surface} space-y-1 rounded-md border p-3`}>
              <p className="font-mono text-xs text-muted-foreground">{surface}</p>
              {TEXT_TOKENS.map(([className, name]) => (
                <p key={name} className={`${className} text-sm`}>
                  {name}：庫存不足 3 件
                </p>
              ))}
              <Input aria-label={`${surface} 上的輸入框`} placeholder="輸入框邊界與提示文字" className="mt-2" />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {FILL_TOKENS.map(([className, name]) => (
            <span key={name} className={`${className} rounded-md px-3 py-2 text-sm font-medium`}>
              {name}
            </span>
          ))}
        </div>
        <div className="flex items-center gap-1" aria-label="圖表資料色 chart-1 到 chart-5">
          {CHART_TOKENS.map((className) => (
            <span key={className} className={`${className} h-8 w-14 rounded-sm`} />
          ))}
          <span className="ml-2 text-xs text-muted-foreground">chart-1…5：只用在圖形，不當文字色</span>
        </div>
      </Section>

      <Section title="Typography" description="中英數混排不手打空白，間距交給 text-autospace；數字用等寬。">
        <div className="max-w-measure space-y-2">
          <p className="text-2xl font-semibold">頁面標題 text-2xl／600</p>
          <p className="text-base font-semibold">卡片標題 text-base／600</p>
          <p className="text-sm">
            內文 text-sm：已選3件物品，共NT$1,280。QR標籤可以用A4紙列印，每頁最多24張；說明段落每行不超過40個全形字，超過就換行。
          </p>
          <p className="text-sm tabular-nums text-muted-foreground">
            {formatDate("2027-01-31", locale)}・{formatDateTime("2027-01-31T15:11:49Z", locale, "Asia/Taipei")}・
            {formatRelativeDay("2027-01-29", locale, new Date(2027, 0, 31))}
          </p>
        </div>
      </Section>

      <Section title="Block states" description="載入、空白、讀取失敗長得不一樣；重試只有一種寫法。">
        <div className="grid w-full gap-4 md:grid-cols-3">
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-2 text-base font-semibold">載入中</h3>
            <BlockLoading rows={3} />
          </div>
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-2 text-base font-semibold">沒有資料</h3>
            <BlockEmpty action={<Button size="sm">新增物品</Button>}>還沒有物品。</BlockEmpty>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-2 text-base font-semibold">讀取失敗</h3>
            <BlockError error={new NetworkError(null)} onRetry={() => setRetries((n) => n + 1)} />
            <BlockError error={new TimeoutError(12000)} onRetry={() => setRetries((n) => n + 1)} />
            <BlockError error={new ApiError(403, { detail: "forbidden" })} />
            <p className="mt-2 text-xs text-muted-foreground tabular-nums">已按重試 {retries} 次</p>
          </div>
        </div>
      </Section>

      <Section title="List rows" description="手機清單用的收據行：一行主文字、一行次要資訊、右側數值，分隔線取代卡片邊框。">
        <div className="w-full max-w-xl">
          <BackLink href="/items">物品</BackLink>
          <RowList aria-label="示範清單">
            <ListRow
              href="/items"
              title="衛生紙"
              subtitle="客廳・收納櫃上層"
              value="12 包"
              badge={<Badge variant="secondary">庫存不足</Badge>}
            />
            <ListRow
              leading={<Checkbox aria-label="選取洗衣精" />}
              title="洗衣精補充包（名稱很長時會換行，不會被截斷，也不會把右邊的數量擠出畫面）"
              subtitle="陽台・洗衣機旁"
              value="3 包"
              actions={
                <Button variant="ghost" size="icon" aria-label="編輯洗衣精補充包">
                  <Pencil aria-hidden className="size-4" />
                </Button>
              }
            />
            <ListRow title="只有一行的列" value="1" />
          </RowList>
        </div>
      </Section>

      <Section title="Controls" description="開關、核取方塊、單選的可見尺寸不變，命中區擴大到 44px。">
        <div className="flex items-center gap-3">
          <Switch id="foundation-switch" defaultChecked />
          <Label htmlFor="foundation-switch">到期提醒</Label>
        </div>
        <div className="flex items-center gap-3">
          <Checkbox id="foundation-check" defaultChecked />
          <Label htmlFor="foundation-check">包含已封存的物品</Label>
        </div>
        <RadioGroup defaultValue="a" className="flex gap-6">
          <div className="flex items-center gap-3">
            <RadioGroupItem id="foundation-radio-a" value="a" />
            <Label htmlFor="foundation-radio-a">每天</Label>
          </div>
          <div className="flex items-center gap-3">
            <RadioGroupItem id="foundation-radio-b" value="b" />
            <Label htmlFor="foundation-radio-b">每週</Label>
          </div>
        </RadioGroup>
      </Section>

      <Section title="Form errors" description="長表單送出失敗時，頂端列出錯誤並可跳到欄位；欄位下方仍有各自的訊息。">
        <div className="w-full max-w-md space-y-4">
          {showSummary && (
            <ErrorSummary
              errors={[
                { label: "電子郵件", message: "電子郵件格式不正確。", fieldId: "foundation-email" },
                { label: "數量", message: "不能小於0。", fieldId: "foundation-quantity" },
              ]}
            />
          )}
          <div className="space-y-2">
            <Label htmlFor="foundation-email">電子郵件</Label>
            <Input id="foundation-email" type="email" defaultValue="someone@" aria-invalid aria-describedby="foundation-email-error" />
            <p id="foundation-email-error" className="text-sm text-destructive">
              電子郵件格式不正確。
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="foundation-quantity">數量</Label>
            <Input id="foundation-quantity" inputMode="numeric" defaultValue="-1" aria-invalid aria-describedby="foundation-quantity-error" />
            <p id="foundation-quantity-error" className="text-sm text-destructive">
              不能小於0。
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setShowSummary((value) => !value)}>
            切換錯誤摘要
          </Button>
        </div>
      </Section>

      <Section title="Destructive actions" description="可復原的用「復原」toast；不可復原的用置中確認框，確認鍵是 destructive 樣式。">
        <div className="w-full max-w-md">
          <RowList aria-label="可移到垃圾桶的物品">
            {DEMO_ITEMS.filter((item) => !trashed.includes(item)).map((item) => (
              <ListRow
                key={item}
                title={item}
                actions={
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`將${item}移到垃圾桶`}
                    onClick={() => {
                      setTrashed((current) => [...current, item])
                      showUndoToast(`已將${item}移到垃圾桶`, {
                        undoLabel: "復原",
                        onUndo: () => setTrashed((current) => current.filter((name) => name !== item)),
                      })
                    }}
                  >
                    移到垃圾桶
                  </Button>
                }
              />
            ))}
          </RowList>
        </div>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive">永久刪除</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>要永久刪除這件物品嗎？</AlertDialogTitle>
              <AlertDialogDescription>照片與異動紀錄會一起刪除，無法復原。</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction variant="destructive">永久刪除</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Section>
    </>
  )
}
