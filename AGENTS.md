# AGENTS.md — Clinic Fourteens

Evergreen engineering, security, and hygiene rules for the **Clinic Fourteens** monorepo (`frontend/`, `backend/`, `shared/`, `devops/`, `docs/`).

## Canonical Specifications
- @docs/PRD-1.md — Foundation, roles, global NFRs, M1–M3 (`FR-01`..`FR-28`)
- @docs/PRD-2.md — M4–M7 clinical care, Doctor Workspace, tickets & alerts (`FR-29`..`FR-55`)
- @docs/PRD-3.md — M8–M9 accordion Store Dashboard, `2B` SEO, `5A` PII, 7+1 audits (`FR-56`..`FR-82`)
- @docs/DESIGN.md — `#C6E7FF` / `#D4F6FF` / `#FBFBFB` / `#FFDDAE`, typography, motion, 6 UI states
- @docs/Architecture.md — Tier 0 `$0/mo` Next.js + Fastify 5 + PostgreSQL 16 + 7 DIP adapters
- @docs/Database.md — Drizzle schema, `CHECK` constraints, `FOR UPDATE` locks, `INSERT`-only audits
- @docs/stories.md — `US-01`..`US-24` (`100%` traceability to `FR-01`..`FR-82`)
- @docs/PLAN-1.md, @docs/PLAN-2.md, @docs/PLAN-3.md — Iteration 1 wave plans (`0B`..`Final Wave`)

## Non-Negotiable Product & Domain Rules
- **Budget & Region:** `$0/month` free-cost Tier 0 target; Indonesia (`Rp` / IDR `bigint`, `Asia/Jakarta` WIB).
- **Zero `"sandbox"` Copy:** Never render `"sandbox"`, `"mock"`, or `"fake"` in UI labels, badges, buttons, or API errors.
- **Strict Paid Finality:** Once `PAID`, zero cancel or refund UI, API routes, or ledger states exist for orders, live chats, or appointments.
- **Obat Keras Dual Path:** Public Add-to-Cart disabled; doctor-signed `Ed25519` E-Prescription (issued outside chat, 7-day expiry) unlocks Path A (online cart) OR Path B (offline pickup slip QR), both gated by fresh 16-digit KTP NIK re-entry + Face Confirmation.
- **Coupons:** `scope = 'OTC_ONLY'` (1 per order; never applied to *Obat Keras*, live chats, or appointments).
- **Durations & Caps:** Live chat `15:00` (starts on doctor's first reply -> `Wrap-Up` -> dual close / `24h` auto-close; `5/5` cap releases on `DOCTOR_CLOSE_PENDING`; normal-fee *lembur*). Appointments `30 min` (`>= 2d` WIB advance, `09:00–16:00`, break toggle `11:30–13:00`, 24h hold).
- **Single Admin Portal:** `BASIC_ADMIN`, `ADMIN_MANAGER`, and `DEVELOPER` share `[ADMIN_ROUTE_PREFIX]` (no standalone Developer page). 7-category accordion nav + 3–4 card top KPI strips with `(i)` tooltips on every page.

## Security, Cryptography & Media Rules
- **4-Layer Non-Guessable URLs:** 128-bit+ UUIDv4/v7 IDs; server-only `ADMIN_ROUTE_PREFIX` isolated from public JS bundles/`robots.txt`/`sitemap.xml`; uniform `404` stealth parity + `Referrer-Policy: no-referrer`; hard server AuthN/RBAC/ownership checks.
- **Cryptography:** `argon2` (Argon2id) for passwords & optional PINs; `AES-256-GCM` for KTP NIK, face artifacts, e-wallet tokens, and chat messages; `HMAC-SHA256` for OTP digests, KTP binding hash, and QR tags; `Ed25519` for E-Prescriptions.
- **Media Pipelines:** All images -> magic-byte check (no SVG/HTML), EXIF strip, `.webp` (`<= 5 MB`). Doctor STR/SIP -> `.pdf` ONLY (`%PDF-` check, no active JS/Launch), served inline to new-tab `PDF.js <canvas>` watermarked viewer (`Cache-Control: no-store`).
- **Immutable Audits:** `clinic_app` DB role has `SELECT, INSERT` ONLY on all 7 Admin Manager audit tables + `developer_access_logs`. Atomic commit inside the business transaction; fail-closed on error.
- **Privacy Walls:** `BASIC_ADMIN`/`ADMIN_MANAGER` never receive chat message text or symptom `.webp` URLs; `DEVELOPER` step-up + inline reason logs to `developer_access_logs`; PostHog Free Tier strictly PII-scrubbed.

## Git, Testing & Repo Hygiene
- Develop on disposable `wave/*` branches off `release/v1.0.0` (never directly on `master`).
- **Never commit/push:** `.worktrees/`, `.env`, `.env*` (incl. `.env.example`), `docs/THREAT_MODEL_*.md`, `.agents/rules/`, `CHANGELOG.md`, `**/*.dev.*`, `**/tests/dev/`, `**/*.local.*`, keys, `secrets/`, `playwright-report/`, `test-results/`.
- **Detached tests only:** `backend/tests/{unit,integration}/`, `frontend/tests/{unit,e2e,pages}/`, `shared/tests/` (zero root `tests/`).
- Write release test reports solely to `docs/releases/test-reports/vX.Y.Z-TEST-REPORT.md`.
- Every CRUD, payment, chat-close, void, revoke, and PII unlock UI uses `CrudConfirmModal`.
- Every screen implements all 6 UI states (`Populated`, `Loading`, `Empty`, `Validation Error`, `API Error`, `Permission Guard`) with `0` critical/serious `axe-core` issues and `0` horizontal overflow at `390x844`.