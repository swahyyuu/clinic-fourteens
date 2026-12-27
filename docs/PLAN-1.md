# `docs/PLAN-1.md` — Clinic Fourteens Iteration 1 Wave Plan (Foundation & Module Group A)

* **Volume:** `PLAN-1 of 3` (`Wave 0B`, `Wave 0C`, and Module Group A Vertical Slices `Wave 1.1`..`Wave 1.4`)

* **Scope Covered:** Monorepo & CI Bootstrap, Design System & `docs/references/` Visual Gate, plus **M1–M3 (`FR-01`..`FR-28`, `US-01`..`US-11`)**

* **Status:** Locked V1.0 Execution Plan | **Version:** `1.0.0` | **Budget:** **\$0/month (Tier 0)**

* **Linked Specs:** [`docs/PRD-1.md`](./PRD-1.md), [`docs/DESIGN.md`](./DESIGN.md), [`docs/Architecture.md`](./Architecture.md), [`docs/Database.md`](./Database.md), [`docs/stories.md`](./stories.md)

## 1. Iteration 1 Git, Branching & OpSec Rules

* **Release Base Branch:** `release/v1.0.0` (never develop directly on `master`).

* **Disposable Wave Branches:** Every wave runs on a dedicated branch `wave/0b-bootstrap`, `wave/0c-design-shell`, `wave/1.1-public-seo`, etc., off `release/v1.0.0`, merged back only after all Wave Verification Gates pass.

* **Strict Never-Push Exclusions (Enforced by CI from `Wave 0B`):** `.worktrees/`, `.env`, `.env*` *(including `.env.example`)*, `docs/THREAT_MODEL_APP.md`, `docs/THREAT_MODEL_DEVOPS.md`, `.agents/rules/`, `CHANGELOG.md`, local dev test files (`**/*.dev.*`, `**/tests/dev/`, `**/*.local.*`), keys, `secrets/`, `playwright-report/`, and `test-results/`.

* **Zero `"sandbox"` Guard:** Automated CI grep fails if any user-facing UI component, badge, button, or API error string contains `"sandbox"`.

* **Test Reports Target:** Release test summaries write exclusively to `docs/releases/test-reports/v1.0.0-TEST-REPORT.md`.

## 2. `Wave 0B` — Monorepo Bootstrap, Postgres 16, Security Primitives & CI

* **Branch:** `wave/0b-bootstrap`

* **Goal:** Stand up the runnable `$0/mo` local Docker monorepo, PostgreSQL 16 + Drizzle schema, core cryptography/media pipelines, and working GitHub Actions CI before writing feature UI.

### Deliverables

1. **Monorepo & Local Docker Parity (`devops/compose.local.yaml`):**
   * Initialize `frontend/` (Next.js App Router, React 19, TypeScript, Tailwind CSS), `backend/` (Fastify 5, TypeScript, Zod, Drizzle ORM), and `shared/` (shared Zod schemas & enums).
   * Configure `devops/compose.local.yaml` running PostgreSQL 16, Mailpit (local email OTP capture), Fastify 5 backend, and Next.js frontend with `/api/*` same-origin proxy.
   * Implement `/healthz`, `/readyz`, and graceful `SIGTERM` drain (`15s`).

2. **Database Schema, `INSERT`-Only Audit Privileges & Seeder (`docs/Database.md`):**
   * Author Drizzle schema & initial expand-and-contract migration covering all tables, `CHECK` constraints (`expiry_date >= manufacture_date + 6 months`, BPOM NIE regex, `scope = 'OTC_ONLY'`), and partial unique indexes (`appointments`, `user_addresses`).
   * Provision `clinic_app` DB role with `SELECT, INSERT` only (`REVOKE UPDATE, DELETE, TRUNCATE`) on all 7 Admin Manager audit tables + `developer_access_logs`.
   * Implement deterministic idempotent `backend/src/db/seed.ts` (5 V1 specialties, 3 *Golongan Obat*, 4 dosage forms, 4 manufacturers, 12+ medicines including 1 batch `<=90d` from expiry, 5 doctors with sample `.pdf` STR/SIP files, 3 staff roles, 2 customers, 4 published + 1 draft SEO articles, 1 OTC coupon).

3. **Security, Cryptography & Media Pipelines (`backend/src/security/`):**
   * `argon2` (Argon2id `m=19456, t=2, p=1` min) for passwords & optional PINs.
   * `AES-256-GCM` AEAD helper (96-bit IV, AAD, `key_version`), keyed `HMAC-SHA256` helper, and `Ed25519` E-Prescription signer/verifier.
   * `sharp` `.webp` upload pipeline (`<= 5 MB`, magic-byte check rejecting SVG/HTML, EXIF/GPS strip, `.webp` encode) and `%PDF-` STR/SIP validator (rejecting `/JavaScript`, `/Launch`, `/OpenAction`, `/EmbeddedFile`).
   * `Idempotency-Key` middleware (UUIDv4, 24h TTL, SHA-256 body hash), SSRF outbound URL filter, structured JSON log redactor, CSRF + `HttpOnly`/`Secure`/`SameSite` session middleware, and `ADMIN_ROUTE_PREFIX` uniform `404` stealth guard.

4. **Continuous CI (`.github/workflows/ci.yml`):**
   * Wire ESLint, dual `tsc --noEmit` (`frontend` + `backend` + `shared`), `gitleaks`, OpSec exclusion check, no-`"sandbox"` check, and Vitest unit tests.

### Verification Gate (`Wave 0B`)

* `docker compose -f devops/compose.local.yaml up` boots cleanly; `/healthz` and `/readyz` return `200 OK`.
* Backend unit tests verify Argon2id, AEAD round-trip, `Ed25519` tamper rejection, `.webp` SVG rejection, `%PDF-` magic-byte rejection, and `INSERT`-only DB role blocking `DELETE` on `orders_audit`.
* `.github/workflows/ci.yml` passes green on `wave/0b-bootstrap`.

## 3. `Wave 0C` — Design System Tokens, Layout Shells & `docs/references/` Visual Gate

* **Branch:** `wave/0c-design-shell`

* **Goal:** Implement `docs/DESIGN.md` tokens, typography, motion choreography, reusable primitives, and both layout shells, verified against the 3 finalized anchors in `docs/references/`.

### Deliverables

1. **Design Tokens & Typography:**
   * Configure CSS custom properties (`--cf-sky: #C6E7FF`, `--cf-cyan: #D4F6FF`, `--cf-surface: #FBFBFB`, `--cf-apricot: #FFDDAE`, deep clinical inks) and load `Plus Jakarta Sans`, `Inter`, and `Geist Mono` (`tabular-nums`).
   * Configure `MotionConfig reducedMotion="user"` using `motion` (`motiondivision/ai-kit`) + CSS (`--dur-micro: 120ms`, `--dur-base: 200ms`, `--dur-panel: 280ms`, `transform` + `opacity` only).

2. **Storefront & Public Shell:**
   * **Sticky Centered Rounded-Pill Navbar** (`backdrop-blur`, scroll elevation settle, zero `[ADMIN_ROUTE_PREFIX]` links, mobile drawer with `0` overflow at `390x844`).
   * **Multi-Column Footer** with prominent Clinic Fourteens logo lockup + brand caption.
   * **Floating Back-to-Top Pill** appearing smoothly after `400px` scroll.
   * **Split-Screen Auth Layout** (`3A`) for `/login`, `/register`, `/verify-email`, `/forgot-password`.

3. **Store Dashboard Shell (`[adminPrefix]/` — Layer 2 Bundle Isolation):**
   * Server-verified `[adminPrefix]` matching server-only `process.env.ADMIN_ROUTE_PREFIX` (mismatch -> `notFound()` uniform `404` + `Referrer-Policy: no-referrer`).
   * **7-Category Collapsible Accordion Sidebar** (role-filtered, active parent auto-expand, collapsed alert dots) + **Adaptive 3–4 Card Top KPI Strip with `(i)` Tooltips** + static data table shell with compact 3-dot (`...`) filter popover.

4. **Shared UI Primitives:**
   * `CrudConfirmModal` (Routine `#C6E7FF`, Paid Finality `#FFDDAE`, Destructive `#DC2626`, focus trap, disabled loading state).
   * `GolonganObatBadge` (color-independent Green / Blue / Red-`"K"`), `ProviderLogoSlot` (with crisp fallback badges), and fixed-height 6-UI-state skeletons (`CLS < 0.05`).

### Verification Gate (`Wave 0C`)

* Playwright visual & responsive checks at `1440x900` and `390x844` against `docs/references/01-landing.png`, `02-catalog.png`, and `03-admin-dashboard.png` (honoring all `PRD*.md` precedence overrides).
* `axe-core` scan reports `0` critical and `0` serious violations; CI bundle-grep verifies zero `[ADMIN_ROUTE_PREFIX]` strings in public JS chunks.

## 4. `Wave 1.1` — M1 Public Landing, SEO Articles, Doctor Directory & New-Tab `.pdf` STR/SIP Preview

* **Branch:** `wave/1.1-public-seo`

* **Mapped Requirements:** `FR-01`..`FR-07` (`US-01`..`US-04`)

### Deliverables

* **Backend (`modules/public-seo/`):**
  * `GET /api/public/landing`, `GET /api/public/faq`, `GET /api/public/articles`, `GET /api/public/articles/:slug` (`PUBLISHED` only, `404` otherwise), `GET /api/public/doctors`, `GET /api/public/doctors/:id`.
  * `GET /api/public/doctors/:id/credentials/:type/token` (rate-limited short-lived viewer token) and `GET /api/public/doctors/:id/credentials/:type/stream` (`Content-Disposition: inline`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`).
* **Frontend (`app/(public)/`, `app/doctors/[id]/credentials/[type]/`):**
  * SSR Landing page (`/`), searchable Usage Guide & FAQ (`/guide`, `/faq`), SEO Health Articles index & reader (`/articles`, `/articles/:slug` with canonical + JSON-LD `Article` + `sitemap.xml` excluding `[ADMIN_ROUTE_PREFIX]`).
  * Specialist Directory (`/doctors`) with live `Online` / `Online (Lembur)` / `Busy` (`5/5`) / `Offline` pills & Doctor Profile (`/doctors/:opaqueDoctorId`).
  * Dedicated new-tab **PDF.js `<canvas>`** view-only STR/SIP viewer with diagonal verification watermark, zero download/print toolbar, and `@media print { display: none }`.

### Verification Gate (`Wave 1.1`)

* Integration tests confirm unpublished articles return `404` and raw private `.pdf` keys without viewer tokens return `404`.
* Playwright POM **J1** (`LandingPage -> ArticleDetailPage -> DoctorDirectoryPage -> DoctorProfilePage -> CredentialPreviewTab`) + `axe-core` pass in CI.

## 5. `Wave 1.2` — M2 Identity, Email OTP, Optional PIN, Devices, Leaflet Addresses & E-Wallets

* **Branch:** `wave/1.2-auth-identity`

* **Mapped Requirements:** `FR-08`..`FR-14` (`US-05`..`US-08`)

### Deliverables

* **Backend (`modules/auth-identity/`):**
  * Email OTP registration + UU PDP consent logging (`user_consents`), `email_outbox` + Mailpit/Brevo/Resend adapter, login, password reset (revoking other sessions), Argon2id optional 6-digit PIN toggle + 5-fail 30-min lockout, tracked active devices & remote revocation.
  * Profile `PATCH` (strict BOPLA allowlist blocking `role`/`kyc_status`/`doctor_badge`), `.webp` avatar upload, Leaflet map-pinpoint addresses (Indonesia bounds check, single-primary atomic toggle), and demo-safe OVO/GoPay/DANA wallet linking (`AES-256-GCM` AEAD).
* **Frontend (`app/(auth)/`, `app/(storefront)/account/`):**
  * Split-screen Register, Email OTP Verify (60s resend timer), Login (Password + optional PIN tab), Forgot/Reset Password.
  * Account Settings pages: Profile (`.webp` avatar + `"Doctor"` badge when doctor shops personally), Security & PIN, Active Devices, Addresses & OpenStreetMap/Leaflet Map (with tile-failure manual fallback), and Linked E-Wallets (with provider logo slots). All mutations gated by `CrudConfirmModal`.

### Verification Gate (`Wave 1.2`)

* Integration tests verify 5-fail OTP invalidation, 5-fail PIN lockout, remote device revocation returning `401`, BOPLA `role` tampering rejection, and AEAD encryption of linked wallet tokens.
* Playwright POM **J2** (`RegisterPage -> EmailOtpVerifyPage -> AccountSecurityPage -> AddressBookPage`) + `axe-core` pass in CI.

## 6. `Wave 1.3` — M3 BPOM/CPOB Catalog, *Obat Keras* Guard, Wishlist, Cart & OTC-Only Coupons

* **Branch:** `wave/1.3-pharmacy-catalog-cart`

* **Mapped Requirements:** `FR-15`..`FR-19`, `FR-21` (`US-09`, `US-10`)

### Deliverables

* **Backend (`modules/pharmacy-orders/`):**
  * `GET /api/public/pharmacy` (search across brand/generic/ingredient/symptoms/BPOM NIE, quick filters, pagination `<= 24`) and `GET /api/public/pharmacy/:slug` (15-char BPOM NIE, CPOB, manufacturer, earliest unexpired FEFO batch, 7 clinical fields).
  * Server-side *Obat Keras* public cart guard (`POST /api/cart/items` rejects *Obat Keras* without a valid signed E-Prescription with `403`/`422`).
  * Wishlist CRUD, server-validated Cart CRUD (FEFO unexpired stock cap), and OTC-only single-coupon engine (`scope = 'OTC_ONLY'`, applying strictly to OTC subtotal on mixed carts).
* **Frontend (`app/(public)/pharmacy/`, `app/(storefront)/cart/`, `account/wishlist/`):**
  * Pharmacy Catalog with smooth `motion` card reveal, filter sidebar, quick chips, and Green/Blue/Red-`"K"` badges.
  * Product Detail page with BPOM/CPOB specs, Blue-dot warning box, and *Obat Keras* disabled Add-to-Cart + `"Consult Specialist (Discounted Rate)"` CTA.
  * Wishlist & Cart pages with OTC coupon input and double-confirmed item removal.

### Verification Gate (`Wave 1.3`)

* Integration tests verify direct API *Obat Keras* cart rejection, FEFO stock capping, and mixed-cart OTC-only coupon math (`10%` of `Rp 100.000` OTC + `Rp 80.000` *Obat Keras* = `Rp 10.000`).
* Playwright catalog, wishlist, and cart tests + `axe-core` pass in CI.

## 7. `Wave 1.4` — M3 Path A E-Prescription Cart Unlock, FEFO Paid-Finality Checkout, Tracking & Reviews

* **Branch:** `wave/1.4-checkout-orders-reviews`

* **Mapped Requirements:** `FR-20`, `FR-22`..`FR-28` (`US-10`, `US-11`)

### Deliverables

* **Backend (`modules/pharmacy-orders/` + `modules/prescriptions-kyc/` Path A hook):**
  * `GET /api/account/prescriptions[/:id]` & `POST /api/prescriptions/:id/add-to-cart` (verifies `Ed25519` signature, `< 7d` expiry, KYC pass, locks exact `prescribed_qty`, mutually exclusive with Path B).
  * `POST /api/checkout/shipping-rates` (Regular, Instant/Same-Day, Clinic Self-Pickup `Rp 0`), `POST /api/checkout/orders` (`Idempotency-Key`, `ORDER BY expiry_date ASC, id ASC FOR UPDATE` FEFO deduction, coupon quota lock, Path A `CONSUMED_ONLINE` lock).
  * `POST /api/payments/:id/confirm`, `POST /api/webhooks/payments` (`HMAC-SHA256`, `<=5m` replay window, late-callback `PAYMENT_RECONCILIATION_ALERT`).
  * `POST /api/account/orders/:id/cancel-unpaid` (strictly `PENDING_PAYMENT`; zero post-paid cancel/refund routes), `confirm-received`, and `POST /api/account/orders/:id/items/:itemId/review` (`COMPLETED` only, 1 per item, `.webp` photos).
* **Frontend (`app/(storefront)/checkout/`, `account/orders/`, `account/prescriptions/`):**
  * Checkout flow with shipping selector, payment methods (linked e-wallets, QRIS, Bank VA, Card — provider logo slots, zero `"sandbox"` copy), and **Paid Finality** `CrudConfirmModal`.
  * Order History, Order Detail progress stepper (zero cancel/refund UI once paid), Verified Review modal, and Patient E-Prescription Wallet (mutually exclusive Path A vs. Path B buttons).

### Verification Gate (`Wave 1.4`)

* Integration concurrency tests verify deterministic FEFO deduction without overselling, `Idempotency-Key` replay safety, late-webhook `PAYMENT_RECONCILIATION_ALERT`, and `409` on duplicate reviews or post-paid cancel attempts.
* Playwright POM **J3**, **J4**, and **J5** (Doctor personal storefront purchase with `"Doctor"` badge) + `axe-core` pass in CI.