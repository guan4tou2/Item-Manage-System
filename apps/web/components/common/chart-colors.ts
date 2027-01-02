/**
 * 圖表資料色（DESIGN.md §3.4）：藍、青、紫、琥珀、巖灰，亮暗主題各有一組，對卡片底 ≥ 3:1。
 * 只用在圖形（長條、折線、色塊）；圖例與標籤文字用 foreground。超過五個系列時從頭循環，
 * 並以圖例或直接標示區分，不再新增顏色。
 */
export const CHART_COLORS = [
  'hsl(var(--chart-1))',
  'hsl(var(--chart-2))',
  'hsl(var(--chart-3))',
  'hsl(var(--chart-4))',
  'hsl(var(--chart-5))',
] as const

export function chartColor(index: number): string {
  return CHART_COLORS[index % CHART_COLORS.length] ?? CHART_COLORS[0]
}
