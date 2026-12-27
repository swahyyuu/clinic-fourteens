# `docs/PLAN-3.md` — Clinic Fourteens Iteration 1 Wave Plan (Module Group C & Final Wave)

* **Volume:** `PLAN-3 of 3` (Module Group C Vertical Slices `Wave 1.9`..`Wave 1.12` + `Final Wave` Release Verification)

* **Scope Covered:** **M8–M9 (`FR-56`..`FR-82`, `US-19`..`US-24`)** — Accordion Store Dashboard Ops, Counter Pickup Slip Redemption, `2B` SEO Editorial Gate, BPOM/CPOB Products & 90d Alerts, 5 Independent Master Data Screens, OTC Coupons, Staff Provisioning, `.pdf` STR/SIP Management, `5A` 15-Min PII Requests, `DEVELOPER` Full-Authority Inline Audit, PostHog Analytics & Exports, and **7+1 Immutable Audit Logs**

* **Foundation Reference:** Inherits Git/branching (`wave/*` off `release/v1.0.0`), OpSec exclusions, zero-`"sandbox"` guard, and CI rules from [`docs/PLAN-1.md`](./PLAN-1.md) and [`docs/PLAN-2.md`](./PLAN-2.md).

* **Status:** Locked V1.0 Execution Plan | **Version:** `1.0.0` | **Budget:** **\$0/month (Tier 0)**

* **Linked Specs:** [`docs/PRD-3.md`](./PRD-3.md), [`docs/DESIGN.md`](./DESIGN.md), [`docs/Architecture.md`](./Architecture.md), [`docs/Database.md`](./Database.md), [`docs/stories.md`](./stories.md)

## 1. `Wave 1.9` — M8 Store Dashboard Overview, Orders/Couriers Ops, Counter Slip Redemption, Clinical Ops & Tickets Ops

* **Branch:** `wave/1.9-admin-core-ops`

* **Mapped Requirements:** `FR-56`..`FR-63`, `FR-69`, `FR-70` (`US-19`, `US-20`)

### Deliverables

1. **Backend (`modules/admin-governance/` — Ops Slice):**

   * `GET [ADMIN]/overview` & `GET [ADMIN]/notifications`: Role-scoped KPI aggregates, first-time login greeting flag, and categorized admin notification bells (`BASIC_ADMIN`: 6 categories; `ADMIN_MANAGER`/`DEVELOPER`: + `Approvals`, `Staff & SIP`, `PII & Audit`).

   * `GET/PATCH [ADMIN]/orders[/:id]` & `GET/PATCH [ADMIN]/couriers[/:id]`: Paid-finality order progression (`PAID_PROCESSING -> PACKING -> SHIPPED` / `READY_FOR_PICKUP -> COLLECTED`), courier rate/tracking updates, and atomic writes to `orders_audit` / `couriers_audit`.

   * `GET [ADMIN]/pickup-slips/lookup`, `POST [ADMIN]/pickup-slips/:id/redeem`, `POST [ADMIN]/pickup-slips/:id/void`: Verifies HMAC QR payload & `expires_at > now()`, locks `e_prescriptions` (`SELECT ... FOR UPDATE`) for `ACTIVE_PICKUP -> REDEEMED_OFFLINE` (`409 Already Redeemed` on concurrent counter tabs; hides raw KTP from `BASIC_ADMIN`); Void restricted to `ADMIN_MANAGER`/`DEVELOPER` (restores FEFO stock).

   * `GET/PATCH [ADMIN]/clinical-ops/*` & `GET/PATCH [ADMIN]/tickets[/:id]`: Appointment counter check-in (`CHECKED_IN -> COMPLETED`/`NO_SHOW`), **metadata-only** live chat ops (explicit output DTO stripping message bodies and `.webp` symptom URLs), and support ticket ops with live **`3 × 24h` UU PDP SLA countdown** on `PRIVACY_DATA_RIGHTS_UUPDP` tickets (`support_tickets_audit`).

   * `GET/POST [ADMIN]/reconciliation-alerts`: Late-payment reconciliation queue for `ADMIN_MANAGER`/`DEVELOPER` (`orders_audit`).

2. **Frontend (`app/[adminPrefix]/`):**

   * Overview (greeting banner + 4 KPI cards with `(i)` tooltips + quick-action queues), Orders Ops, Pickup Slips Counter (QR/Ref lookup + double-confirmed redeem), Couriers Ops, Clinical Ops (metadata only), and Support Tickets Ops — all inside the 7-category collapsible accordion sidebar with static tables and compact 3-dot (`...`) filter popovers.

### Verification Gate (`Wave 1.9`)

* Integration tests verify uniform `404` for non-staff probes on `[ADMIN]/*`, concurrent counter pickup double-redemption rejection (`409`), zero chat message/symptom fields in `BASIC_ADMIN`/`ADMIN_MANAGER` responses, and atomic audit writes.

* Playwright POM **J10** (`AdminLoginPage -> AdminOverviewPage -> AdminOrdersPage -> AdminPickupSlipsPage -> AdminTicketsPage`) + `axe-core` pass in CI.

## 2. `Wave 1.10` — M8 `2B` SEO Editorial Gate, BPOM/CPOB Products, `<=90d` Batches, 5 Master Data Screens & OTC Coupons

* **Branch:** `wave/1.10-admin-catalog-seo-masterdata`

* **Mapped Requirements:** `FR-64`..`FR-68` (`US-21`)

### Deliverables

1. **Backend (`modules/admin-governance/` — Catalog, Master Data & Editorial Slice):**

   * `GET/POST/PATCH [ADMIN]/articles[/:id]` & `POST [ADMIN]/articles/:id/publish-action`: Enforces `2B` role split (`BASIC_ADMIN` creates/edits `DRAFT` and submits `PENDING_REVIEW`; BOPLA DTO rejects `BASIC_ADMIN` setting `PUBLISHED`/`UNPUBLISHED`/`ARCHIVED` with `403`), server-side HTML XSS sanitizer, `.webp` cover upload, and atomic `seo_articles_audit` writes.

   * `GET/POST/PATCH [ADMIN]/products[/:id]` & `[ADMIN]/products/:id/batches`: Enforces 15-char BPOM NIE regex, CPOB reference, 7 clinical fields, `.webp` product gallery, `LOT-YYYYMM-XXXX` format, `expiry_date >= manufacture_date + 6 months` (`422` if shorter), `<= 90d` `EXPIRING_SOON` alert KPI & notification, automatic exclusion of expired batches, and atomic `products_audit` writes.

   * `GET/POST/PATCH/DELETE [ADMIN]/master-data/:type[/:id]` (5 screens: Categories/Diseases, Drug Classifications, Dosage Forms, Manufacturers, Doctor Specializations): `BASIC_ADMIN` read-only; `ADMIN_MANAGER`/`DEVELOPER` full CRUD; `409 In Use` on deleting referenced records.

   * `GET/POST/PATCH [ADMIN]/coupons[/:id]`: Enforces `scope = 'OTC_ONLY'` and atomic `coupons_audit` writes.

2. **Frontend (`app/[adminPrefix]/articles/`, `products/`, `master-data/[type]/`, `coupons/`):**

   * `2B` SEO Articles editor & review queue, Products & Batch/Lot modal (with 90-day expiry visual badges), 5 independent Master Data screens, and OTC-Only Coupons screen — each with its 3–4 card top KPI strip + `(i)` tooltips and `CrudConfirmModal`.

### Verification Gate (`Wave 1.10`)

* Integration tests verify `BASIC_ADMIN` `403` on article publish, `< 6 months` batch `422` rejection, malformed BPOM NIE `422` rejection, `409 In Use` on referenced Master Data delete, and `scope = 'OTC_ONLY'` enforcement.

* Playwright POM **J11** (`2B` SEO draft -> Manager publish -> `seo_articles_audit`) & **J12** (Manufacturer -> BPOM Product -> Batch `<=90d` alert) + `axe-core` pass in CI.

## 3. `Wave 1.11` — M9 Staff Provisioning, `.pdf` STR/SIP Upload, `5A` 15-Min PII Requests & `DEVELOPER` Inline Audit

* **Branch:** `wave/1.11-governance-staff-pii-dev`

* **Mapped Requirements:** `FR-71`..`FR-74` (`US-22`, `US-23`)

### Deliverables

1. **Backend (`modules/admin-governance/` — Governance & Privacy Vault Slice):**

   * `GET/POST/PATCH [ADMIN]/staff[/:id]` & `POST [ADMIN]/staff/:id/credentials/:type`: `ADMIN_MANAGER` provisions/manages `DOCTOR` & `BASIC_ADMIN` (`403` on touching `ADMIN_MANAGER`/`DEVELOPER`); `DEVELOPER` manages all staff tiers. Enforces **`.pdf`-only** (`%PDF-` magic bytes, rejects `/JavaScript`/`/Launch`/`/OpenAction`/`/EmbeddedFile`) STR/SIP uploads stored outside public webroot, `<= 90d` SIP expiry alerts, email OTP onboarding invite, and `FR-55` paid-session protection on doctor suspension.

   * `GET/POST [ADMIN]/pii-requests` & `GET [ADMIN]/pii-requests/:id/view` (`5A`): Reason-coded, single-record **15-minute** view-only unmasking session for `ADMIN_MANAGER`/`DEVELOPER` (`BASIC_ADMIN` `403`), logging `(actor_id, target_user_id, reason_code, note, started_at, expires_at, ip_hash)` atomically before decrypting AEAD KTP/face data; `Cache-Control: no-store`, zero export route, hard `403` on expiry.

   * `POST [ADMIN]/developer/step-up` & `POST [ADMIN]/developer/inspect` (`DEVELOPER` only): Enforces `SameSite=Strict` + 30-min idle session + PIN/OTP step-up verification + inline reason code logging atomically into `INSERT`-only `developer_access_logs` before returning read-only decrypted Live Chat messages, private `.webp` symptom streams, or raw KTP/face records inside the same Store Dashboard pages.

2. **Frontend (`app/[adminPrefix]/staff/`, `pii-requests/`, inline `DEVELOPER` controls):**

   * Staff Management + `.pdf`-only STR/SIP uploader, PII Requests screen with watermarked 15-minute countdown panel (auto-clearing DOM state on close/expiry, zero download buttons), and inline `DEVELOPER` step-up + reason-code inspection modal embedded directly in `Live Chat Audit`, `Clinical Ops`, and `PII Requests` (zero standalone Developer portal page).

### Verification Gate (`Wave 1.11`)

* Integration tests verify `ADMIN_MANAGER` `403` on `DEVELOPER` accounts, `%PDF-` magic-byte rejection of renamed `.png`, `5A` PII session hard-lock at `expires_at`, and atomic `developer_access_logs` insertion on `DEVELOPER` decryption (rolling back fail-closed if log insert fails).

* Playwright POM **J13** (Staff `.pdf` STR/SIP + `5A` 15-min PII Request) & **J14** (`DEVELOPER` same-dashboard step-up + inline Live Chat content audit + `developer_access_logs`) + `axe-core` pass in CI.

## 4. `Wave 1.12` — M9 PostHog Free Tier Analytics, Sanitized Reports, 7+1 Immutable Audit Logs & UU PDP Breach Log

* **Branch:** `wave/1.12-analytics-reports-audits`

* **Mapped Requirements:** `FR-75`..`FR-82` (`US-24`)

### Deliverables

1. **Backend (`modules/admin-governance/` — Analytics, Exports & Audit Slice):**

   * `GET [ADMIN]/analytics`: Combines native DB KPI rollups for the 3 V1 OKR funnels (`OTC Checkout`, `Chat -> Rx -> Fulfillment`, `Appointment Confirm-to-Pay`) with non-blocking (`<= 1.5s`), PII-scrubbed **PostHog Free Tier** telemetry.

   * `POST [ADMIN]/reports/export`: Streams `$0` native **CSV** (formula-injection neutralized: prefixes `=`, `+`, `-`, `@`, `\t`, `\r` with `'`) and **Printable HTML/PDF** across all 7 operational/financial report types — strictly excluding raw KTP NIKs, face artifacts, chat text, and symptom image URLs.

   * `GET [ADMIN]/audit/:domain`: Read-only paginated views for all **7 Admin Manager-only immutable audit logs** (`orders`, `couriers`, `products`, `tickets`, `coupons`, `articles`, `live-chats`) + `GET [ADMIN]/audit/developer-access` (`DEVELOPER` only).

   * `GET/POST [ADMIN]/breach-incidents`: UU PDP Pasal 46 breach readiness log with mandatory 3 notice fields (*exposed data scope, incident time/cause, remediation steps*) and `3 × 24h` SLA timer.

2. **Frontend (`app/[adminPrefix]/analytics/`, `reports/`, `audit/[domain]/`):**

   * Analytics dashboard (area/donut charts matching `DESIGN.md`), Reports generator (CSV + print-stylesheet PDF), 7+1 immutable Audit Log views (zero edit/delete buttons; `BASIC_ADMIN` blocked `403`), and UU PDP Incident Readiness panel.

### Verification Gate (`Wave 1.12`)

* Integration tests verify PostHog payload contains zero PII fields, CSV export neutralizes `=CMD()` formula cells, `BASIC_ADMIN` receives `403` on all 7 audit routes, and `clinic_app` DB role cannot `UPDATE`/`DELETE` any of the 7+1 audit tables.

* Playwright analytics, report export, and audit log verification + `axe-core` pass in CI.

## 5. `Final Wave` — Full Iteration 1 Verification, `v1.0.0-TEST-REPORT.md` & Stage 3 Handoff

* **Branch:** `wave/final-v1.0.0-verify` (off `release/v1.0.0`)

* **Goal:** Prove every single requirement (`FR-01`..`FR-82`), security invariant, concurrency lock, and visual/a11y standard end-to-end before entering Stage 3 DevOps (`docs/DEPLOY_PLAN.md`) and the Option-A Pre-Master Security Gate.

### Full Release Verification Checklist

1. **Automated Test Suite (Zero Skipped Critical Tests):**

   * `shared/`, `backend/` unit + real-PostgreSQL integration suite (all 7 `SELECT ... FOR UPDATE` concurrency races: 5-chat cap, 30-min appt slots, FEFO batches, E-Prescription single-use, first-time KTP binding, OTC coupon quota, 4h `"Doctor Online"` cooldown).

   * **Full Playwright E2E POM Suite (`J1`..`J14`)** across Desktop (`1440x900`) and Mobile (`390x844`) with `0` horizontal overflow and `0` uncaught console/page errors.

   * **`axe-core` Accessibility Sweep:** `0` critical and `0` serious violations across all public, storefront, doctor, and admin surfaces.

2. **Security, Privacy & OpSec Audit:**

   * `gitleaks` clean; OpSec check confirms zero restricted files (`.worktrees/`, `.env*`, `THREAT_MODEL_*.md`, `.agents/rules/`, `CHANGELOG.md`, `*.dev.*`) tracked in Git.

   * Zero `"sandbox"` strings anywhere in UI/API; zero `[ADMIN_ROUTE_PREFIX]` strings in public JS bundles, `robots.txt`, or `sitemap.xml`.

   * Uniform `404` stealth parity verified on `[ADMIN_ROUTE_PREFIX]` and cross-user opaque IDs; `Cache-Control: no-store` & `Referrer-Policy: no-referrer` verified on clinical/PII/STR-SIP responses.

3. **Release Test Report & Next-Stage Handoff:**

   * Generate **`docs/releases/test-reports/v1.0.0-TEST-REPORT.md`** summarizing pass/fail counts, coverage, concurrency proofs, and `axe-core` results.

   * Hand off cleanly to **Stage 3 (`docs/DEPLOY_PLAN.md`)** for Tier 0 (`$0/month`) production deployment, encrypted backup/restore drill, `< 2 min` rollback verification, and the **Option-A Sequential Double-Field Pre-Master Security Gate (`final-security-gate`)**: Field 1 (`docs/THREAT_MODEL_APP.md`) -> fix FIRST -> Field 2 (`docs/THREAT_MODEL_DEVOPS.md`) -> fix -> `SECURITY GATE PASSED` -> merge to `master` (Stage 4 Launch).