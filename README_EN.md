# 🏠 Item Management System v2

> v2 runs on Next.js 16, FastAPI, and PostgreSQL 16. The `v1-final` tag preserves the retired Flask and Jinja2 version.

Inventory for homes and small teams: track where things are, who borrowed what, what's expiring, what's running low. Includes camera QR scanning, AI image recognition, installable PWA, webhooks, and LINE/Telegram/Email/Web Push notifications.

<div align="center">

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Python](https://img.shields.io/badge/python-3.13+-green.svg)
![FastAPI](https://img.shields.io/badge/FastAPI-0.162.6-009688.svg)
![Next.js](https://img.shields.io/badge/Next.js-16-black.svg)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16+-blue.svg)
![Docker](https://img.shields.io/badge/docker-ready-blue.svg)
![API Tests](https://img.shields.io/badge/API%20tests-1672%20passed-brightgreen.svg)
![Web Tests](https://img.shields.io/badge/Web%20tests-1076%20passed-brightgreen.svg)

[Features](#-features) •
[Quick Start](#-quick-start) •
[Architecture](#-architecture) •
[API](#-api) •
[Docs](#-documentation) •
[Changelog](CHANGELOG.md) •
[License](#-license)

[繁體中文](README.md)

</div>

---

## ✨ Features

For tasks, feature entry points, permissions, and limits, see the [requirements and features map](docs/product/requirements-features.md) (Traditional Chinese).

Start with room and category templates on the dashboard. Review stale counts and missing details under Home, and preview what your family will see before sharing. Administrators can check backups, jobs, notifications and storage under Settings → System health.

### Items & organization
- 📦 **Item CRUD** — name, description, quantity, image, notes, tags, favorite
- 🏷 **Categories / tags / custom fields** — item types + custom fields + templates
- 📍 **Location hierarchy** — floor / room / zone with manual sort order and floor-plan images
- 🏢 **Warehouses** — isolation across physical sites (garage, office, storage unit)
- ⭐ **Favorites** — quick access to items you use often

### QR & scanning
- 🏷 **Label generation** — per-item QR label PNG
- 🖨 **Printable** — A4 multi-cell print preview page
- 📷 **Camera scan** — `/scan` opens the camera; scanning a system-issued QR jumps directly to the item
- 🆔 **Bare UUID fallback** — works with UUIDs or full URLs

### AI assistance
- 🤖 **Gemini image recognition** — upload a photo, get name / description / category / tag suggestions in one tap
- 🗣 **Chinese-first prompt** — returns Traditional Chinese

### Loans & movement
- 🤝 **Loan records** — who, what, when do you expect it back
- ⏰ **Overdue flagging** — dashboard auto-marks `is_overdue`
- 🔄 **Transfer history** — location / warehouse changes are logged

### Notifications
- 📧 **Email** (SMTP via fastapi-mail)
- 💬 **LINE Messaging API push**
- 📱 **Telegram Bot `sendMessage`**
- 🔔 **Web Push + VAPID**
- ♻️ **Fail-soft** — a failing channel never blocks the notification itself

### Stocktake & inventory
- 📋 **Batch stocktake** — session scan → apply deltas → quantity log written automatically
- 🚨 **Low stock alerts** — `quantity < min_quantity` surfaces on the dashboard, sorted by deficit
- 📊 **Quantity history** — every change records old → new + reason + user
- 📸 **Version snapshots** — full-state snapshot before material edits

### Webhooks & open API
- 🔗 **Webhook dispatch** — user HTTP endpoints subscribe to `item.created` / `item.updated` / `item.deleted`
- 🔐 **HMAC-SHA256 signature** — `X-IMS-Signature` header
- 🔑 **Personal Access Tokens** — `ims_pat_` prefix, stored as SHA-256
- 🧾 **Audit log** — sensitive ops all recorded

### Dashboard & stats
- 📊 **Overview** — items / quantity / categories / locations / warehouses / low stock / active loans
- 📈 **30-day item trend** — dense daily area chart
- 🥧 **Distribution charts** — category / location / warehouse / tag
- 📝 **Activity feed** — merged quantity log, loans, returns, version snapshots

### Data in/out
- 📥 **Bulk CSV import** — dry-run preview, per-row validation, failure reasons with row numbers
- 📤 **CSV export** — streamed output that respects query filters
- 💾 **Account data backup** — `GET /api/backup/export` versioned JSON; back up image files separately

### Collaboration
- 👥 **Groups** — share item visibility across users
- 🔒 **Group roles** — admin / editor / viewer; viewers have read-only access
- 📜 **Audit** — who did what

### Mobile / PWA
- 📱 **Install to home screen** — full PWA manifest (Android + iOS)
- ⚡ **Home-screen shortcuts** — long-press the icon to jump to Scan / New Item / Dashboard
- 🌐 **Offline page** — service worker cache + fallback
- 🌐 **Offline changes** — add items while the app is open, or edit and delete items already open; changes stay on this device until synced, and you choose which version to keep if someone else changed the item
- 🔄 **Background sync** — Chromium browsers support syncing after the tab closes; Safari and Firefox (including iOS) sync when you next open the app. Offline edits/deletions keep you on the current page; check conflicts and failures next time you open the app. Automatic sync scheduling after reconnection and real Android Chrome remain untested
- 🎨 **Dark mode** — follow system or manual toggle
- 🌍 **i18n** — Traditional Chinese + English

---

## 🚀 Quick Start

### Docker Compose (recommended)

```bash
git clone https://github.com/guan4tou2/Item-Manage-System.git
cd Item-Manage-System
cp .env.example .env       # fill in GEMINI_API_KEY, SMTP, etc. as needed
make install
make up
# → http://localhost/
```

For a fresh installation, choose “Create account” on the login page or open `/signup`. The [account setup guide](docs/DEVELOPMENT.md#建立第一個帳號) also covers API registration. After signing in, choose “Become the first admin” in Settings if no administrator exists.

### Local development without Docker

Use Python 3.13, Node.js 22, pnpm 9.12.0, uv, and a reachable PostgreSQL 16 instance. Start the API and web app separately. The Compose database port is internal to Docker. For the local database connection, API base URL, and environment variables, see the [development guide](docs/DEVELOPMENT.md).

### Required env vars

| Var | Purpose |
|-----|---------|
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | JWT signing secret |
| `MEDIA_DIR` | Upload storage path |
| `GEMINI_API_KEY` | (opt) enables AI recognition |
| `SMTP_HOST` / `SMTP_USER` / `SMTP_PASSWORD` | (opt) email notifications |
| `LINE_CHANNEL_ACCESS_TOKEN` | (opt) LINE push |
| `TELEGRAM_BOT_TOKEN` | (opt) Telegram push |
| `VAPID_PRIVATE_KEY` / `VAPID_PUBLIC_KEY` | (opt) Web Push |

See [.env.example](.env.example) for common settings and [the API configuration](apps/api/app/config.py) for the full list.

---

## 🏗 Architecture

| Location | Stack and responsibility |
| --- | --- |
| [`apps/api/`](apps/api) | FastAPI, SQLAlchemy, Pydantic, and Alembic |
| [`apps/web/`](apps/web) | Next.js App Router, shadcn/ui, Tailwind, and next-intl |
| [`packages/api-types/`](packages/api-types) | TypeScript types generated from OpenAPI |
| [`nginx/`](nginx) · [`docker-compose.yml`](docker-compose.yml) | HTTP reverse proxy and service orchestration |

- **Database**: PostgreSQL 16 (prod) / SQLite (tests). Cross-backend columns unified through custom `GUID` and `JSONType` decorators
- **Auth**: JWT access token (15 min) + httpOnly refresh cookie (7 day)
- **Migrations**: Alembic (current head `0047`)
- **OpenAPI**: auto-generated by FastAPI; TS types in `packages/api-types` regen after every schema change
- **Tests**: pytest-asyncio + FastAPI TestClient (1672 passed); vitest + jsdom (1076 passed across 169 files)

---

## 🔌 API

Full spec is auto-generated by FastAPI:

- Dev: http://localhost:8000/api/docs (Swagger UI)
- OpenAPI JSON: http://localhost:8000/api/openapi.json
- Repo: [`packages/api-types/openapi.json`](packages/api-types/openapi.json)

The API documentation and schema URLs are enabled by default in development. Set `API_DOCS_ENABLED` to override the default. The offline schema export for `make gen-types` works independently of that setting. For database readiness checks, structured logs and request IDs, or the nginx Content Security Policy, see the [deployment guide](Deployment_Guide_zh-TW.md).

Main route families:

| Prefix | Purpose |
|--------|---------|
| `/api/auth` | register / login / refresh / logout |
| `/api/items` | CRUD + search + favorites + bulk CSV + labels |
| `/api/categories` · `/api/locations` · `/api/warehouses` · `/api/tags` | taxonomy |
| `/api/items/{item_id}/loans` | loan lifecycle |
| `/api/stats/*` | overview / by-category / by-location / by-warehouse / by-tag / low-stock / active-loans / trend / activity / recent |
| `/api/notifications` | in-app notifications |
| `/api/webhooks` | custom HTTP hooks + HMAC signing |
| `/api/images` | upload / fetch / delete |
| `/api/ai/suggest-from-image` | Gemini recognition |
| `/api/backup/export` | data export |
| `/api/admin/*` | admin (user list, audit log) |

---

## 📚 Documentation

See the [documentation index](DOCS_INDEX.md) for the full guide and repository map.

| Task | Documentation |
| --- | --- |
| Get started or look up a workflow | [User workflows](docs/product/user-flows.md) · [User manual](User_Manual_zh-TW.md) |
| Develop locally or find source code | [Development guide](docs/DEVELOPMENT.md) · [Source directory map](DOCS_INDEX.md#原始碼目錄) |
| Deploy or operate the service | [Deployment guide](Deployment_Guide_zh-TW.md) · [Scheduling guide](docs/scheduling.md) |
| View the Traditional Chinese overview | [繁體中文 README](README.md) |

The guides linked here are in Traditional Chinese.

---

## 🧪 Tests

```bash
# API
make test-api
# → 1672 passed

# Web
make test-web
# → 1076 passed across 169 files
```

---

Phase 52 e2e：主代理以 Docker Compose 重建的完整 stack（PostgreSQL）跑 Playwright chromium，涵蓋離線修改（1280px／375px）、衝突後選「用我的版本」、離線刪除與關閉分頁後 CDP 觸發 `sync` 五個情境；完整結果：**104 passed／1 skipped**（Docker Compose 完整 stack，chromium）。

## 🛠 Contributing

1. Branch from `main`: `git checkout -b feat/my-thing`
2. Each phase is best developed in an isolated worktree at `.claude/worktrees/<name>`
3. Before the PR: run both test suites, regen api-types, typecheck the web app
4. Commit message style: `feat: Phase N — …`

---

## 📜 License

MIT — see [LICENSE](LICENSE).
