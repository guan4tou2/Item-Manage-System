# IMS v2 指令入口。部署只需要 Docker Compose；開發另需 uv（Python 3.13）、Node.js 22、pnpm 9.12.0。
# 沒有 make 的主機（Windows）請用 scripts/ims.ps1，目標名稱相同：  ./scripts/ims.ps1 up
.DEFAULT_GOAL := help
.PHONY: help install dev up up-tunnel down ps logs migrate gen-types test test-api test-web typecheck lint e2e backup backup-verify audit

# Windows 的 Python 預設以 locale（如 cp950）寫 stdout；固定 UTF-8，讓 gen-types 在各平台輸出一致。
export PYTHONUTF8 := 1

# 以 uv run 執行，不寫死 .venv/bin（Windows 是 .venv/Scripts）；--frozen 不更動 uv.lock。
UV_RUN := uv run --frozen --extra test
# 帶上 tunnel profile，down／ps／logs 才會涵蓋 cloudflared。
COMPOSE_ALL := docker compose --profile tunnel

help: ## 顯示可用指令
	@awk 'BEGIN {FS = ":.*## "} /^[a-z0-9-]+:.*## / {printf "  %-14s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## 依 lockfile 安裝 API 測試依賴與 workspace 依賴（開發用；部署不需要）
	cd apps/api && uv sync --frozen --extra test
	pnpm install --frozen-lockfile

dev: ## 啟動 Web 開發伺服器（API 需另開終端啟動）
	pnpm --filter @ims/web dev

up: ## 建置並啟動 Compose 服務（用已提交的 api-types，不需要本機 Python／Node）
	docker compose up -d --build

up-tunnel: ## 同 up，並啟動 Cloudflare Tunnel（需在 .env 設定 TUNNEL_TOKEN）
	docker compose --profile tunnel up -d --build

down: ## 停止 Compose 服務（含 tunnel；保留 volumes）
	$(COMPOSE_ALL) down

ps: ## 顯示 Compose 服務狀態
	$(COMPOSE_ALL) ps

logs: ## 追蹤 Compose 服務日誌
	$(COMPOSE_ALL) logs -f

migrate: ## 將本機 API 資料庫遷移至 head（Compose 的 API 啟動時會自動遷移）
	cd apps/api && $(UV_RUN) alembic upgrade head

gen-types: ## 匯出 OpenAPI 並產生 TypeScript 型別（改動 API schema 後執行並提交）
	cd apps/api && $(UV_RUN) python scripts/export_openapi.py > ../../packages/api-types/openapi.json
	pnpm --filter @ims/api-types gen:types

test: test-api test-web ## 執行 API 與 Web 單元測試

test-api: ## 執行 API pytest
	cd apps/api && $(UV_RUN) python -m pytest -q

test-web: ## 執行 Web Vitest 測試
	pnpm --filter @ims/web test

typecheck: ## 檢查 workspace TypeScript 型別
	pnpm typecheck

lint: ## 執行 API ruff 與 workspace lint
	cd apps/api && $(UV_RUN) ruff check .
	pnpm lint

e2e: ## 執行 Playwright（需已啟動完整服務與安裝瀏覽器）
	pnpm --filter @ims/web test:e2e

backup: ## 立即做一次線上備份到 BACKUP_DIR（預設 ./backups）
	docker compose run --rm backup once

backup-verify: ## 驗證最新一份備份的校驗碼與可讀性
	docker compose run --rm backup verify

audit: ## 稽核鎖定的 Python 與正式 Node 依賴（需網路）
	@audit_file=$$(mktemp); trap 'rm -f "$$audit_file"' EXIT; \
	cd apps/api && uv lock --check && \
	uv export --extra test --no-hashes --no-emit-project -q > "$$audit_file" && \
	uvx pip-audit -r "$$audit_file" --no-deps --disable-pip
	pnpm audit --prod --audit-level=high
