import { execFileSync } from "node:child_process"

/**
 * 以 SQL 預置 API 沒有寫入面的前置狀態（管理員身分、物品的建立時間）。
 *
 * docker-compose.yml 的專案名稱固定是 `ims-v2`，也就是正式部署的名稱。在同一台機器上
 * 對著另一組測試服務跑 e2e 時，`docker compose exec` 會連到正式資料庫。所以這裡一定要
 * 明確指定受測的 Compose 專案，沒指定就停下來，不猜預設值；影響的列數不是一列也視為連錯資料庫。
 */
export function updateOneRow(sql: string): void {
  const project = process.env.E2E_COMPOSE_PROJECT
  if (!project) {
    throw new Error(
      "請設定 E2E_COMPOSE_PROJECT 為受測服務的 Compose 專案名稱（例如 ims-e2e），測試前置需要寫入它的資料庫。",
    )
  }
  const output = execFileSync(
    "docker",
    ["exec", `${project}-postgres-1`, "psql", "-U", "ims", "-d", "ims", "-v", "ON_ERROR_STOP=1", "-c", sql],
    { encoding: "utf8", stdio: "pipe" },
  )
  if (output.trim() !== "UPDATE 1") {
    throw new Error(`預期更新一列，${project} 的資料庫回覆「${output.trim()}」；確認 E2E_COMPOSE_PROJECT 與 E2E_BASE_URL 是同一組服務。`)
  }
}
