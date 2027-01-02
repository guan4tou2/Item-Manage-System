# 🏠 Item Management System v2

> v2 runs on Next.js 16, FastAPI, and PostgreSQL 16. The `v1-final` tag preserves the retired Flask and Jinja2 version.

Inventory for homes and small teams: track where things are, who borrowed what, what's expiring, what's running low. It is used mainly in the browser: phones and desktops share one URL and the same features, each with its own layout (header navigation and tables on desktop, a five-item bottom bar and single-row lists on phones), and it installs as a PWA. Includes camera QR scanning, Taiwan e-invoice import, AI image recognition, webhooks, and in-app / Web Push / email notifications. Self-hosted with Docker Compose, with an optional Cloudflare Tunnel for access from outside the home; sign-up is invite-only. LINE and Google sign-in, LINE / Telegram notifications and the LINE group bot are optional add-ons; everything works without them.

<div align="center">

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Python](https://img.shields.io/badge/python-3.13+-green.svg)
![FastAPI](https://img.shields.io/badge/FastAPI-0.168.4-009688.svg)
![Next.js](https://img.shields.io/badge/Next.js-16-black.svg)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16+-blue.svg)
![Docker](https://img.shields.io/badge/docker-ready-blue.svg)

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

On a new install, "Set up household spaces" on Home previews location and category templates before applying them. Review stale counts and missing details under My home, and preview what your family will see before sharing. Administrators can check backups, jobs, notifications and storage under Settings → System health.

### Interface and navigation
- **Home** — the first page after sign-in lists only what needs attention: expiring items, low stock, items on loan, reminders and recent activity. Totals and valuation are under Statistics
- **Desktop** — the header lists Home, Items, Scan, Shop, My home, Statistics, Stocktake, Locations, Lists and Family sharing; entries that do not fit move into More
- **Phone** — a bottom bar with Home, Items, Scan, Shop and My home; everything else is in the menu at the top left
- **Undo instead of confirm** — reversible actions (use, restock, move to trash) run at once and offer Undo; only irreversible actions ask for confirmation
- **Settings** — six groups: Account, Notifications, Family members, Data, Optional connections, Advanced

### Items & organization
- 📦 **Items** — name, description, quantity, image, notes, tags, favorite; each list row has Use 1 and Add 1; unsaved form input is kept on the device
- 🗑 **Trash** — deleted items can be restored, or deleted forever after confirmation
- 🏷 **Categories / tags / custom fields** — the category tree and tags are managed under Settings → Categories and tags; plus item types, custom fields and templates
- 📍 **Location hierarchy** — any depth; typing `廚房/冰箱/冷凍層` creates all three levels at once; reorder, move, and floor-plan images
- 👪 **Shared locations and categories** — share a top-level entry and the whole family uses one tree; new top-level entries are shared by default for a family group's owner and admins and private for everyone else; existing trees are never shared or merged automatically
- 🏢 **Warehouses** — isolation across physical sites (garage, office, storage unit)
- ⭐ **Favorites** — quick access to items you use often

### QR & scanning
- 🏷 **Label generation** — per-item QR label PNG
- 🖨 **Printable** — A4 multi-cell print preview page
- 📷 **Camera scan** — `/scan` opens the camera; a household item shows its quantity on the same page, where you can use or restock it
- ⌨️ **Works without a camera** — type a barcode, item ID or keyword; a USB barcode scanner works on desktop
- 🧾 **E-invoice QR import** — scan the two QR codes on a Taiwan e-invoice receipt (電子發票證明聯) to import the purchased lines as drafts for review; paper receipts only, and long invoices carry only part of their lines in the QR codes
- 🔎 **Barcode product lookup** — an unknown barcode is first matched against your household's own history; external lookup (Open Food Facts / Open Library) is off by default, and coverage of Taiwan products is incomplete

### AI assistance
- 🤖 **Image recognition** — upload a photo, get name / description / category / tag suggestions in one tap; works with Gemini or Cloudflare Workers AI
- 📷 **Create a room from a photo** — list the cabinets and drawers in a room photo, confirm, and get locations marked on the picture
- 🗣 **Chinese-first prompt** — returns Traditional Chinese

### Loans & movement
- 🤝 **Loan records** — who, what, when do you expect it back
- ⏰ **Overdue flagging** — overdue loans are marked on Home, in the item list and on the item page
- 🔄 **Transfer history** — location / warehouse changes are logged

### Notifications
- 📧 **Email** (SMTP via fastapi-mail)
- 💬 **LINE Official Account** (optional) — push notifications; link an account with a one-time code or by signing in with LINE; add the bot to a family LINE group for digests and the `/查`, `/低庫存`, `/即將到期`, `/採買` lookup commands (everyone in the group sees the replies)
- 📱 **Telegram Bot `sendMessage`**
- 🔔 **Web Push + VAPID**
- ♻️ **Fail-soft** — a failing channel never blocks the notification itself

### Stocktake & inventory
- 📋 **Stocktake** — one row per item, grouped by location; confirm matching counts in one tap and type only the differences; completing applies the deltas and writes the quantity log
- 🧺 **Batches and expiry** — entering an expiry date when adding an item turns on batch tracking; reminders 30 days before, 7 days before and on the day
- 💊 **Daily use** — enter how much of a supplement or pet food is used each day to estimate when it runs out; anything running out within two weeks is listed on Home and in the restock suggestions, with a notice when 7 days are left
- 🚨 **Low stock alerts** — `quantity < min_quantity` is listed on Home, sorted by deficit; the notification is withdrawn once the item is restocked
- 👪 **Family alerts** — low stock, expiry, running out and overdue loans of shared items reach every family member, and each person can turn them off
- 📊 **Quantity history** — every change records old → new + reason + user
- 📸 **Version snapshots** — full-state snapshot before material edits

### Webhooks & open API
- 🔗 **Webhook dispatch** — user HTTP endpoints subscribe to `item.created` / `item.updated` / `item.deleted`
- 🔐 **HMAC-SHA256 signature** — `X-IMS-Signature` header
- 🔑 **Personal Access Tokens** — `ims_pat_` prefix, stored as SHA-256
- 🧾 **Audit log** — sensitive ops all recorded

### Home & statistics
- 🏠 **Home** — expiring items, low stock, items on loan, reminders and recent activity
- 📊 **Statistics** — inventory value, items added in the last 30 days, and counts by category / location / tag / warehouse; includes items shared by family
- 🗓 **Reports** — generated weekly and monthly
- 📝 **Recent activity** — merged use, restock, loan, return and edit events, shown as plain sentences

### Data in/out
- 📥 **Bulk CSV import** — Chinese or English headers, UTF-8 or Big5; per-row validation with the row, field and reason for each failure; downloadable sample file
- 📤 **CSV export** — includes a UTF-8 BOM so Excel opens it correctly; can include items shared by family
- 💾 **Account data backup** — `GET /api/backup/export` versioned JSON; back up image files separately
- 🧾 **Asset inventory export** — items, photos, model and serial numbers, purchase details and estimated value as a PDF (up to 1000 items) or CSV (up to 5000 rows), for insurance claims or moving

### Accounts & sign-in
- ✉️ **Invite-only sign-up** — by default only people with an administrator's invite link can create an account; the first account on a fresh install becomes the administrator
- 🔑 **Username and password** — the basic sign-in method; needs no external service
- 🔐 **LINE / Google sign-in** — optional; needs your own credentials and an HTTPS URL. Accounts are never merged by email address
- 🛡 **Sign-in protection** — failure throttling and lockout, sign out of all devices, password reset (needs SMTP)

### Deployment & operations
- 🐳 **Docker Compose** — the host only needs Docker; use `scripts/ims.ps1` on Windows and `make` on Linux/macOS
- 🌐 **Cloudflare Tunnel** — optional; no inbound port, static IP or certificate of your own
- ⏱ **Built-in scheduler** — expiry reminders, weekly/monthly reports, daily digests, LINE group digests and webhook retries, with no host cron
- 💽 **Daily automatic backup** — database, images and `.env` to a host directory, kept for 14 days; copying them off the host is up to you

### Family sharing
- 👥 **Family groups** — share items, locations and categories with family; items are private by default
- 🔒 **Roles** — Owner, Admin, Editor, Viewer. Editors can edit, use, restock, lend and return shared items; photos, sharing settings and deletion stay with the item's owner; viewers are read-only
- ✍️ **Two people editing one item** — the later save never overwrites the other person's change; the form lists which fields they changed
- 📜 **Audit** — who did what

### Mobile / PWA
- 📱 **Install to home screen** — full PWA manifest (Android + iOS)
- ⚡ **Home-screen shortcuts** — long-press the icon to jump to Scan / New Item / Home
- 🌐 **Offline page** — service worker cache + fallback
- 🌐 **Offline changes** — add items while the app is open, or edit and delete items already open; changes stay on this device until synced, and you choose which version to keep if someone else changed the item. Using, restocking, shopping and opening new pages need a connection
- 🔄 **Background sync** — Chromium browsers support syncing after the tab closes; Safari and Firefox (including iOS) sync when you next open the app. Offline edits/deletions keep you on the current page; check conflicts and failures next time you open the app. Automatic sync scheduling after reconnection and real Android Chrome remain untested
- 🎨 **Dark mode** — follow system or manual toggle
- 🌍 **i18n** — Traditional Chinese + English; dates and times are always shown in Taipei time

---

## 🚀 Quick Start

### Docker Compose (recommended)

You only need Docker (with Compose v2); no local Python or Node.js.

Linux / macOS:

```bash
git clone https://github.com/guan4tou2/Item-Manage-System.git
cd Item-Manage-System
cp .env.example .env       # replace POSTGRES_PASSWORD and JWT_SECRET; fill in the rest as needed
make up
# → http://localhost/
```

Windows (PowerShell):

```powershell
git clone https://github.com/guan4tou2/Item-Manage-System.git
cd Item-Manage-System
Copy-Item .env.example .env
./scripts/ims.ps1 up
```

`make help` / `./scripts/ims.ps1 help` lists every command (`up-tunnel`, `down`, `ps`, `logs`, `backup`, `backup-verify`, and more).

**Create your own account as soon as the stack is up.** `http://localhost/` opens the sign-in page; while the site has no accounts it shows a "Create the first account" link, or open `/signup` directly. Sign-up is invite-only by default; the first account in an empty database needs no invite and becomes the administrator. Everyone after that joins through a link the administrator creates under Settings → Invites. Do this before exposing the site to the internet. After sign-in you land on Home (`/dashboard`).

At this point the site is fully usable from a phone or desktop browser, with no LINE or Google setup. To let family members connect from outside, follow the order in the [deployment guide](Deployment_Guide_zh-TW.md#第一次對外上線的順序); LINE sign-in, Google sign-in and the LINE Official Account are listed in the same section under [optional add-ons](Deployment_Guide_zh-TW.md#選用的附加功能). Outside access and these add-ons have not yet been exercised with a real tunnel or real credentials; the guide lists [what is unverified](Deployment_Guide_zh-TW.md#尚未實機驗證的部分).

Developers also run `make install` for the test and front-end dependencies; see the [development guide](docs/DEVELOPMENT.md).

### Local development without Docker

Use Python 3.13, Node.js 22, pnpm 9.12.0, uv, and a reachable PostgreSQL 16 instance. Start the API and web app separately. The Compose database port is internal to Docker. For the local database connection, API base URL, and environment variables, see the [development guide](docs/DEVELOPMENT.md).

### Main env vars

| Var | Purpose |
|-----|---------|
| `DATABASE_URL`, `POSTGRES_PASSWORD` | PostgreSQL connection string and password |
| `JWT_SECRET` | JWT signing secret |
| `ENVIRONMENT`, `PUBLIC_WEB_URL`, `CORS_ORIGINS` | set to `production` and your real HTTPS URL when going public |
| `REGISTRATION_MODE` | `invite` (default) or `open` |
| `TUNNEL_TOKEN`, `HTTP_BIND` | (opt) Cloudflare Tunnel |
| `LINE_LOGIN_CHANNEL_ID` / `_SECRET`, `GOOGLE_OAUTH_CLIENT_ID` / `_SECRET` | (opt) LINE / Google sign-in |
| `LINE_CHANNEL_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN` | (opt) LINE Official Account webhook and push |
| `BARCODE_EXTERNAL_LOOKUP_ENABLED` | (opt) external barcode lookup, off by default |
| `SCHEDULER_*`, `BACKUP_*` | built-in scheduler and automatic backup, on by default |
| `GEMINI_API_KEY` | (opt) enables AI recognition with Gemini |
| `CLOUDFLARE_AI_ACCOUNT_ID`, `CLOUDFLARE_AI_API_TOKEN` | (opt) enables AI recognition with Cloudflare Workers AI instead |
| `SMTP_HOST` / `SMTP_USER` / `SMTP_PASSWORD` | (opt) email notifications and password reset |
| `SMTP_PORT` / `SMTP_SECURITY` | (opt) default 587 and `auto`: port 465 uses implicit TLS, any other port STARTTLS; or set `starttls` / `ssl` |
| `TELEGRAM_BOT_TOKEN` | (opt) Telegram push |
| `VAPID_PRIVATE_KEY` / `VAPID_PUBLIC_KEY` | (opt) Web Push |

See [.env.example](.env.example) and the [deployment guide](Deployment_Guide_zh-TW.md#環境設定) for the full list and explanations; [the API configuration](apps/api/app/config.py) is authoritative for API settings.

---

## 🏗 Architecture

| Location | Stack and responsibility |
| --- | --- |
| [`apps/api/`](apps/api) | FastAPI, SQLAlchemy, Pydantic, and Alembic |
| [`apps/web/`](apps/web) | Next.js App Router, shadcn/ui, Tailwind, and next-intl |
| [`packages/api-types/`](packages/api-types) | TypeScript types generated from OpenAPI |
| [`nginx/`](nginx) · [`docker-compose.yml`](docker-compose.yml) | HTTP reverse proxy and service orchestration (including `scheduler`, `backup` and the optional `cloudflared`) |

- **Database**: PostgreSQL 16 (prod) / SQLite (tests). Cross-backend columns unified through custom `GUID` and `JSONType` decorators
- **Auth**: JWT access token (15 min) + httpOnly refresh cookie (7 day); optional LINE / Google OAuth sign-in
- **Migrations**: Alembic (current head `0053`)
- **OpenAPI**: auto-generated by FastAPI; TS types in `packages/api-types` regen after every schema change
- **Tests**: pytest-asyncio + FastAPI TestClient, vitest + jsdom, Playwright; results for each release are recorded in the [changelog](CHANGELOG.md)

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
| `/api/auth` | register / login / refresh / logout, invite check, LINE / Google OAuth |
| `/api/items` | CRUD + search + favorites + bulk CSV + labels + trash and permanent delete + quantity log |
| `/api/inventory` · `/api/shopping` · `/api/stocktakes` · `/api/lists` | use and restock, shopping, stocktakes, lists |
| `/api/groups` | family groups, members, invites and joining |
| `/api/categories` · `/api/locations` · `/api/warehouses` · `/api/tags` | taxonomy |
| `/api/items/{item_id}/loans` | loan lifecycle |
| `/api/stats/*` | overview / by-category / by-location / by-warehouse / by-tag / low-stock / active-loans / trend / activity / recent |
| `/api/notifications` | in-app notifications |
| `/api/webhooks` | custom HTTP hooks + HMAC signing |
| `/api/images` | upload / fetch / delete |
| `/api/ai/suggest-from-image` | Item photo recognition |
| `/api/ai/room-photo` | Storage places in a room photo |
| `/api/barcodes/{code}` · `/api/einvoice` | barcode lookup, e-invoice QR parsing and import |
| `/api/line/webhook` · `/api/groups/{id}/line` | LINE Official Account webhook, family LINE group |
| `/api/asset-inventory` | asset inventory PDF / CSV |
| `/api/backup/export` | data export |
| `/api/admin/*` | admin (user list, audit log, invites) |

---

## 📚 Documentation

See the [documentation index](DOCS_INDEX.md) for the full guide and repository map.

| Task | Documentation |
| --- | --- |
| Get started or look up a workflow | [User workflows](docs/product/user-flows.md) · [User manual](User_Manual_zh-TW.md) |
| Develop locally or find source code | [Development guide](docs/DEVELOPMENT.md) · [Source directory map](DOCS_INDEX.md#原始碼目錄) |
| Deploy, go public or operate the service | [Deployment guide](Deployment_Guide_zh-TW.md) · [Scheduling guide](docs/scheduling.md) · [Backup and restore](docs/operations/service-backup.md) |
| Look up feature details and limits | [Feature reference](FEATURES.md) · [Changelog](CHANGELOG.md) |
| View the Traditional Chinese overview | [繁體中文 README](README.md) |

The guides linked here are in Traditional Chinese.

---

## 🧪 Tests

```bash
make test-api    # API (pytest)
make test-web    # Web (Vitest)
```

On Windows use `./scripts/ims.ps1 test-api` and `./scripts/ims.ps1 test-web`. Test results reported for each phase are recorded in the [changelog](CHANGELOG.md); this README no longer repeats numbers that go stale.

---

## 🛠 Contributing

1. Branch from `main`: `git checkout -b feat/my-thing`
2. Each phase is best developed in an isolated worktree at `.claude/worktrees/<name>`
3. Before the PR: run both test suites, regen api-types, typecheck the web app
4. Commit message style: `feat: Phase N — …`

---

## 📜 License

MIT — see [LICENSE](LICENSE).
