# `docs/Architecture.md` — Clinic Fourteens System Architecture

* **App Category:** Healthcare / Telemedicine & Regulated E-Commerce (Online Pharmacy + Clinical Appointment Booking)
* **Status:** Locked V1.0 Architecture Baseline
* **Version:** `1.0.0`
* **Deployment Tier & Budget:** **Tier 0 (`$0/month` 100% Free-Cost)** — Portable Docker Compose locally + no-card cloud free tiers
* **Linked Specs:** [`docs/PRD-1.md`](./PRD-1.md), [`docs/PRD-2.md`](./PRD-2.md), [`docs/PRD-3.md`](./PRD-3.md), [`docs/DESIGN.md`](./DESIGN.md), `docs/Database.md` *(Pass 3B)*, `docs/stories.md`, `docs/PLAN-1..3.md`, `docs/DEPLOY_PLAN.md`

---

## 1. System Overview & Tier 0 (`$0/month`) Topology

Clinic Fourteens runs as a **TypeScript Monorepo** pairing a **Next.js (App Router, React 19)** web application with a **Fastify 5** modular monolith backend backed by **PostgreSQL 16**.

### 1.1 Logical Request & Cookie Flow (Same-Origin Proxy)
```text
Browser (Customer / Doctor / Staff)
   │
   ├── Public / Storefront / Doctor Workspace ──► Next.js App Router (SSR + Client)
   ├── [ADMIN_ROUTE_PREFIX]/* (Isolated Chunk) ──► Next.js App Router (Server Guard + Admin Shell)
   └── /api/* (Same-Origin Rewrite/Proxy)     ──► Fastify 5 Modular Monolith
                                                      │
         ┌────────────────────────────────────────────┼────────────────────────────────────┐
         ▼                                            ▼                                    ▼
  PostgreSQL 16 (ACID)                      Private Media Storage                Free External Services
  • SELECT ... FOR UPDATE                   • Local Disk (Docker) /              • Brevo / Resend (Email OTP)
  • Partial Unique Indexes                    Supabase Private Bucket (1 GB)     • PostHog Free (PII-Scrubbed)
  • INSERT-only 7+1 Audit Tables            • .webp Images & .pdf STR/SIP        • OpenStreetMap Tiles (Client)
  • email_outbox & Lazy Sweeps              • Zero Public Webroot Access
```

* **Same-Origin Cookie Guarantee:** Next.js proxies `/api/*` (and `/api/sse/*`) to the Fastify 5 backend on the same origin so `HttpOnly`, `Secure`, `SameSite=Lax` (Customer/Doctor) and `SameSite=Strict` (`BASIC_ADMIN`/`ADMIN_MANAGER`/`DEVELOPER`) session cookies work reliably across `$0/mo` cloud hosts without cross-site cookie rejection.
* **Cold-Start Resilience (`$0/mo` Free Compute):** Every time-sensitive business rule (24h unpaid order expiry, 24h appointment payment hold, 24h live chat auto-close safety valve, 7-day E-Prescription expiry, 15-minute PII Request TTL, 90-day batch expiry flag) uses **Hybrid Lazy-on-Read Transactional Evaluation + Idempotent Periodic DB Sweeps** so idle sleeps on free-tier compute never violate state invariants.

### 1.2 Locked Tech Stack (`2A` + `3A` + `4A` + `5A`)
| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend / SSR** | **Next.js (App Router)**, React 19, TypeScript, Tailwind CSS | SSR for SEO (`/`, `/articles/:slug`, `/pharmacy/:slug`, `/doctors`), Storefront, Doctor Workspace, Store Dashboard |
| **UI, Motion & Viewers** | `motion` (`motiondivision/ai-kit`) + CSS, Lucide icons, `Leaflet` (OSM), `pdfjs-dist` (`<canvas>`) | Smooth product reveal, Back-to-Top, accordion sidebar, map pinpoint, non-downloadable `.pdf` STR/SIP viewer |
| **Backend API** | **Fastify 5**, TypeScript, **Zod**, **Drizzle ORM** | Modular monolith REST + SSE real-time live chat, strict BOPLA input/output DTOs, transactional locks |
| **Database** | **PostgreSQL 16** (Docker local / Supabase Free 500 MB or Neon Free 0.5 GB) | ACID `SELECT ... FOR UPDATE`, partial unique indexes, `CHECK` constraints, `INSERT`-only audit privileges |
| **Security & Media** | `argon2` (Argon2id), Node `crypto` (`AES-256-GCM`, `Ed25519`, `HMAC-SHA256`), `sharp` (`.webp`), `%PDF-` inspector | Password/PIN hashing, KTP/chat/wallet AEAD encryption, signed E-Prescriptions, EXIF-stripped `.webp` & `.pdf` validation |
| **Testing & CI** | Vitest, Playwright (POM E2E + `axe-core`), `tsc --noEmit`, ESLint, `gitleaks`, GitHub Actions Free | Continuous CI from `Wave 0B`, test reports to `docs/releases/test-reports/vX.Y.Z-TEST-REPORT.md` |

---

## 2. Monorepo Directory Layout & Detached Test Architecture (`3A`)

```text
clinic-fourteens/
├── frontend/
│   ├── src/
│   │   ├── app/
│   │   │   ├── (public)/                 # /, /guide, /faq, /articles, /doctors, /pharmacy
│   │   │   ├── (auth)/                   # /login, /register, /verify-email, /forgot-password
│   │   │   ├── (storefront)/             # /cart, /checkout, /account/*, /consultations/*
│   │   │   ├── (doctor)/doctor/workspace/# Doctor Workspace (5-chat inbox, Rx tool, calendar)
│   │   │   ├── [adminPrefix]/            # Server-verified against env ADMIN_ROUTE_PREFIX (isolated chunk)
│   │   │   └── doctors/[id]/credentials/[type]/ # Dedicated new-tab PDF.js <canvas> viewer
│   │   ├── components/
│   │   │   ├── ui/                       # Cards, KPI strip + (i) tooltip, CRUD Double-Confirm Modal, BackToTop
│   │   │   ├── layout/                   # Sticky rounded navbar, multi-col footer, 7-group accordion admin shell
│   │   │   └── providers/                # PostHog PII-scrubbed wrapper, MotionConfig (reduced-motion)
│   │   ├── lib/                          # API client (Idempotency-Key), IDR formatter, provider logo registry
│   │   └── styles/                       # DESIGN.md CSS custom properties & Tailwind config
│   ├── public/assets/providers/          # Swappable logo asset slots (OVO, GoPay, DANA, QRIS, Banks, Couriers)
│   └── tests/                            # Detached frontend tests (zero root tests/)
│       ├── unit/                         # Vitest component & formatter tests
│       ├── pages/                        # 1:1 Playwright Page Object Models (J1..J14)
│       └── e2e/                          # Playwright E2E + axe-core + responsive (390x844 & 1440x900)
├── backend/
│   ├── src/
│   │   ├── modules/                      # 9 Modular Monolith domains (Section 3)
│   │   ├── adapters/                     # 7 Macro-Boundary DIP adapters (Section 6)
│   │   ├── security/                     # Argon2id, AEAD, Ed25519, HMAC, CSRF, rate-limit, SSRF guard, WebP/PDF
│   │   ├── db/                           # Drizzle schema, expand-and-contract migrations, seeders
│   │   ├── jobs/                         # Idempotent periodic expiry sweeps + email_outbox worker
│   │   └── server.ts                     # Fastify 5 bootstrap, /healthz, /readyz, graceful SIGTERM (15s)
│   └── tests/                            # Detached backend tests
│       ├── unit/                         # Crypto, BPOM NIE, FEFO, state machine, sanitizer tests
│       └── integration/                  # Real Postgres concurrency (5-chat cap, slots, FEFO, KYC, RBAC)
├── shared/
│   ├── src/
│   │   ├── schemas/                      # Shared Zod DTOs (BPOM NIE, NIK, STR/SIP, IDR, enums)
│   │   └── constants/                    # Roles, Golongan Obat, state machine enums, error codes
│   └── tests/                            # Shared schema validation tests
├── devops/
│   ├── compose.local.yaml                # Postgres 16 + Mailpit + Backend + Frontend (100% free local parity)
│   ├── Dockerfile.frontend               # Multi-stage immutable production image
│   └── Dockerfile.backend                # Multi-stage immutable production image
├── docs/                                 # PRD-1..3.md, DESIGN.md, Architecture.md, Database.md, stories.md, PLAN-1..3.md, DEPLOY_PLAN.md
│   ├── references/                       # 3 finalized anchor PNGs (01-landing, 02-catalog, 03-admin-dashboard)
│   └── releases/test-reports/            # vX.Y.Z-TEST-REPORT.md
└── .github/workflows/ci.yml              # Lint, typecheck, gitleaks, OpSec check, unit/int/E2E
```

---

## 3. Modular Monolith Domain Boundaries (`4A`)

Each domain inside `backend/src/modules/` owns its routes, Zod input/output DTOs, service logic, and transactional queries:

| Module | Directory | Responsibility & PRD Mapping |
| :--- | :--- | :--- |
| **1. Public & SEO** | `modules/public-seo/` | Landing aggregates, FAQ/guide, published SEO articles, `sitemap.xml`, specialist directory, signed `.pdf` STR/SIP stream (`FR-01`..`FR-07`) |
| **2. Auth & Identity** | `modules/auth-identity/` | Email OTP register/reset, Argon2id password + optional PIN lockout, tracked devices/revocation, profile `.webp`, Leaflet addresses, AEAD e-wallet linking (`FR-08`..`FR-14`) |
| **3. Pharmacy & Orders** | `modules/pharmacy-orders/` | BPOM/CPOB catalog, *Golongan Obat* gating, wishlist, cart, OTC-only coupon engine, FEFO checkout, Paid Finality, late-payment reconciliation, tracking, verified reviews (`FR-15`..`FR-27`) |
| **4. Live Chat** | `modules/live-chat/` | Paid general & discounted *Obat Keras* chat, transactional 5-chat cap (`"Busy"`), `09:00–16:00` + *lembur* + break enforcement, SSE messaging, `.webp` symptom images, 15-min `Wrap-Up`, dual close + 24h valve (`FR-29`..`FR-34`) |
| **5. Prescriptions & KYC** | `modules/prescriptions-kyc/` | Outside-chat multi-item `Ed25519`-signed E-Prescriptions, account-bound 16-digit KTP NIK + Face Confirmation, Path A online cart unlock vs. Path B QR pickup slip, 7-day expiry & FEFO restoration (`FR-20`, `FR-28`, `FR-35`..`FR-38`, `FR-60`) |
| **6. Clinic Appointments** | `modules/appointments/` | 30-min WIB slots (`09:00–16:00`, `>= 2d` advance), doctor confirm/decline, 24h payment hold, Paid Finality, doctor live calendar, break toggle & manual blocks (`FR-39`..`FR-43`, `FR-48`..`FR-49`) |
| **7. Doctor Workspace** | `modules/doctor-workspace/` | Doctor availability (`ONLINE`/`LEMBUR`/`OFFLINE`), `N/5` load meter, 4h `"Doctor Online"` cooldown fan-out, signature `.webp` upload, deactivation paid-session guard (`FR-44`..`FR-47`, `FR-55`) |
| **8. Tickets & Alerts** | `modules/tickets-notifications/` | Support tickets + progress bar, UU PDP `PRIVACY_DATA_RIGHTS_UUPDP` `3 × 24h` SLA tracker, categorized Customer/Doctor/Admin notification bells (`FR-50`..`FR-54`, `FR-58`, `FR-63`) |
| **9. Admin Ops & Governance** | `modules/admin-governance/` | `[ADMIN_ROUTE_PREFIX]` ops (orders, couriers, counter slips, `2B` SEO editorial gate, products/batches/90d alerts, 5 Master Data screens, OTC coupons), staff provisioning, `.pdf` STR/SIP upload, `5A` 15-min PII Requests, `DEVELOPER` step-up inline audit, PostHog/CSV/HTML-PDF reports, **7+1 immutable audit logs** (`FR-56`..`FR-82`) |

---

## 4. Frontend Architecture & Layer 2 Bundle Isolation

1. **Zero Public Admin Leakage (Layer 2):**
   * Admin routes live under `frontend/src/app/[adminPrefix]/`. Next.js server middleware/layout compares `[adminPrefix]` against server-only `process.env.ADMIN_ROUTE_PREFIX` (never prefixed with `NEXT_PUBLIC_`). Any mismatch immediately calls `notFound()`, returning a uniform `404 Not Found` with `Referrer-Policy: no-referrer`.
   * Admin components are dynamically imported strictly inside `[adminPrefix]/` layouts so zero admin route strings, nav labels, or audit views appear in public storefront JS chunks, `robots.txt`, or `sitemap.xml` (verified by an automated CI bundle-grep test).
2. **Real-Time Live Chat Transport (SSE + Idempotent HTTP):**
   * Clients subscribe to `GET /api/chats/:sessionId/stream` (Server-Sent Events) for instant messages, typing/status updates, `15:00` `Wrap-Up` transitions, and dual-close events.
   * Outbound messages post via `POST /api/chats/:sessionId/messages` with `client_message_id` (UUIDv4). On network drop, the UI shows `"Reconnecting..."` and backfills missed messages via `GET /api/chats/:sessionId/messages?after=<cursor>`.
3. **Dedicated New-Tab `.pdf` STR/SIP Viewer (`FR-06`):**
   * Clicking `"Preview STR"` / `"Preview SIP"` opens `/doctors/:opaqueDoctorId/credentials/:type` in a new tab (`target="_blank" rel="noopener noreferrer"`).
   * The page fetches a short-lived single-use viewer token, loads `pdfjs-dist` into `<canvas>` elements with a repeating diagonal watermark (`"Clinic Fourteens — Verification Preview Only — <WIB timestamp>"`), zero download/print toolbar buttons, `user-select: none`, and `@media print { display: none !important; }`.
4. **OpenStreetMap + Leaflet Fallback (`FR-13`):**
   * Dynamically imported client-side (`ssr: false`) with Indonesia coordinate bounds (`-11.0..6.2`, `95.0..141.0`). If OSM tiles time out, displays a clean coordinate grid + manual address/notes form so checkout is never blocked.

---

## 5. Backend Architecture, Concurrency & Sweeps

* **Request Lifecycle:** Request ID (`X-Request-Id`) -> Security Headers (`Helmet`/CSP/`Referrer-Policy: no-referrer`) -> Rate Limiter -> Cookie Session + CSRF Check -> RBAC & Ownership Guard -> Zod Input DTO Validation (BOPLA allowlist) -> Idempotency Check (if mutating financial/clinical route) -> Drizzle ACID Transaction (`SELECT ... FOR UPDATE` + Atomic Audit Insert) -> Explicit Output Serializer DTO.
* **Hybrid Expiry Sweeps (`$0/mo` Safe):**
  1. **Lazy-on-Read:** Every read/write on orders, appointments, live chats, E-Prescriptions, or PII Request sessions checks `expires_at <= now()` inside the transaction and flips expired rows immediately.
  2. **Periodic DB Tick:** An idempotent in-process interval (and optional free GitHub Actions / cron ping to a secret-authenticated internal sweep endpoint) sweeps `PENDING_PAYMENT` (>24h), `AWAITING_PAYMENT_24H` (>24h), `DOCTOR_CLOSE_PENDING` (>24h -> `CLOSED_AUTO_24H`), `e_prescriptions` (>7d -> `EXPIRED_7D` + FEFO restore), `pii_requests` (>15m -> `EXPIRED_LOCKED`), `product_batches` (`<=90d` alert & `<=today_wib` expired), and `email_outbox` retries (max 3: `10s`, `60s`, `300s`).

---

## 6. Seven Macro-Boundary DIP Adapters (`backend/src/adapters/`)

| Interface | V1 `$0/mo` Implementation | Contract & V2 Upgrade Ceiling |
| :--- | :--- | :--- |
| `MediaStorageAdapter` | `LocalDiskStorage` (Docker) / `SupabasePrivateStorage` (`1 GB` free) | Stores `.webp` images & `.pdf` STR/SIP under random opaque keys outside public webroot; swap to S3/R2 in V2 |
| `EmailOtpAdapter` | `MailpitAdapter` (local) / `BrevoAdapter` (`300/day`) or `ResendAdapter` (`3,000/mo`) | Backed by `email_outbox` with 3 bounded retries; swap to SES/Postmark when `> 250 emails/day` |
| `PaymentGatewayAdapter` | `DemoSafePaymentAdapter` (OVO/GoPay/DANA link, QRIS, BCA/Mandiri/BNI/BRI VA, Card) | Enforces `HMAC-SHA256` webhook verify, `<=5m` replay window, idempotency, **zero `"sandbox"` copy**; swap to Midtrans/Xendit in V2 |
| `CourierFulfillmentAdapter` | `DemoSafeCourierAdapter` (Regular nationwide, Instant/Same-Day Greater Jakarta, Clinic Self-Pickup `Rp 0`) | Computes zone rates & tracking milestones; swap to Biteship/GoSend API in V2 |
| `KycLivenessAdapter` | `DemoSafeKycAdapter` (16-digit Indonesian NIK validation + camera liveness check + deterministic pass/mismatch test paths) | Fail-closed on camera denial; binds keyed `HMAC-SHA256` + AEAD payload; swap to Dukcapil/VIDA/Privy in V2 |
| `PrescriptionSignerAdapter` | `Ed25519PrescriptionSigner` (canonical JSON snapshot + `key_id` rotation) | Verifies doctor STR/SIP + exact items/qty on Path A & Path B; swap to UU ITE PSrE in V2 |
| `AnalyticsAdapter` | `PostHogFreeAdapter` (1M events/mo, `$0`, `<=1.5s` timeout, fire-and-forget) | Strict PII scrubber strips NIK, email, phone, address, chat text, wallet labels |

---

## 7. Canonical API Matrix (Shadow-Endpoint Hygiene — Zero Refund Routes)

*(All mutating financial/clinical routes require `Idempotency-Key: <uuidv4>`. All authenticated/clinical/PII/STR-SIP responses send `Cache-Control: no-store, private`. `[ADMIN]` denotes `/api/${ADMIN_ROUTE_PREFIX}`.)*

### 7.1 Public & SEO (`/api/public/*`)
| Method & Path | Purpose | Auth / Guard |
| :--- | :--- | :--- |
| `GET /healthz`, `GET /readyz` | Liveness & DB readiness probes | Public |
| `GET /api/public/landing` | Featured categories, top OTC, specialists, latest published articles | Public |
| `GET /api/public/faq` | Searchable usage guide & FAQ items | Public |
| `GET /api/public/articles`, `GET /api/public/articles/:slug` | Published SEO health articles (`404` on non-published) | Public |
| `GET /api/public/doctors`, `GET /api/public/doctors/:id` | Specialist directory & profile (live `Online`/`Lembur`/`Busy` status) | Public |
| `GET /api/public/doctors/:id/credentials/:type/token` | Issue short-lived view-only token (`type = str \| sip`) | Rate-limited |
| `GET /api/public/doctors/:id/credentials/:type/stream` | Inline `.pdf` byte stream for PDF.js `<canvas>` (`no-store`) | Short-lived token |
| `GET /api/public/pharmacy`, `GET /api/public/pharmacy/:slug` | BPOM/CPOB catalog & product detail | Public |
| `GET /api/public/doctors/:id/slots` | 30-min WIB appointment slots (`>= 2d` advance, break/block filtered) | Public |

### 7.2 Auth, Account & Storefront (`/api/auth/*`, `/api/account/*`, `/api/pharmacy/*`)
| Method & Path | Purpose | Auth / Guard |
| :--- | :--- | :--- |
| `POST /api/auth/register`, `POST /api/auth/verify-email`, `POST /api/auth/resend-otp` | Email OTP registration + UU PDP consent | Rate-limited |
| `POST /api/auth/login`, `POST /api/auth/login-pin`, `POST /api/auth/logout` | Password & optional 6-digit PIN login (5-fail lockout) | Rate-limited |
| `POST /api/auth/forgot-password`, `POST /api/auth/reset-password` | Email OTP password reset (revokes other devices) | Rate-limited |
| `GET /api/account/profile`, `PATCH /api/account/profile`, `POST /api/account/avatar` | Profile update (BOPLA-guarded) & `.webp` avatar | Auth |
| `POST /api/account/pin`, `DELETE /api/account/pin` | Enable/change/disable Argon2id login PIN | Auth + Password |
| `GET /api/account/devices`, `DELETE /api/account/devices/:id`, `DELETE /api/account/devices` | Tracked login devices & remote revocation | Auth |
| `GET/POST/PATCH/DELETE /api/account/addresses[/:id]` | Primary/secondary Leaflet map-pinpoint addresses | Auth |
| `GET/POST/DELETE /api/account/wallets[/:id]` | Demo-safe OVO/GoPay/DANA linking (AEAD) | Auth |
| `GET/POST/DELETE /api/account/wishlist[/:productId]` | Wishlist management | Auth |
| `GET/POST/PATCH/DELETE /api/cart[/*]`, `POST /api/cart/coupon` | Server-validated cart + OTC-only single coupon | Auth |
| `POST /api/checkout/shipping-rates`, `POST /api/checkout/orders` | Shipping calculator & FEFO Paid-Finality checkout (`Idempotency-Key`) | Auth |
| `POST /api/payments/:paymentId/confirm`, `POST /api/webhooks/payments` | Payment confirmation & HMAC-verified callback (late-callback alert) | Auth / HMAC |
| `GET /api/account/orders[/:id]`, `POST /api/account/orders/:id/cancel-unpaid`, `POST /api/account/orders/:id/confirm-received` | Order tracking, unpaid-only cancel, receipt confirm | Auth (Owner) |
| `POST /api/account/orders/:id/items/:itemId/review` | Post-completion verified review + `.webp` photos | Auth (Owner) |

### 7.3 Clinical Care, Doctor Workspace & Support (`/api/chats/*`, `/api/prescriptions/*`, `/api/appointments/*`, `/api/doctor/*`, `/api/tickets/*`)
| Method & Path | Purpose | Auth / Guard |
| :--- | :--- | :--- |
| `POST /api/chats/initiate` | Paid general or discounted *Obat Keras* chat (`5`-chat `FOR UPDATE`, no coupons) | Auth |
| `GET /api/chats`, `GET /api/chats/:id`, `POST /api/chats/:id/cancel-unpaid` | Session list, detail, unpaid-only cancel | Auth (Participant) |
| `GET /api/chats/:id/stream`, `GET/POST /api/chats/:id/messages`, `POST /api/chats/:id/attachments` | SSE stream, AEAD text messages, private `.webp` symptom images | Auth (Participant) |
| `POST /api/chats/:id/close-confirm` | Dual-agreement close (`DOCTOR_CLOSE_PENDING` releases slot + 24h valve) | Auth (Participant) |
| `GET /api/account/prescriptions[/:id]` | Patient E-Prescription wallet (STR/SIP + `Ed25519` badge) | Auth (Owner) |
| `POST /api/prescriptions/:id/kyc` | Account-bound 16-digit KTP NIK re-entry + Face Confirmation | Auth (Owner) |
| `POST /api/prescriptions/:id/add-to-cart` | **Path A:** Unlock exact prescribed *Obat Keras* items into cart | Auth (Owner + KYC) |
| `POST /api/prescriptions/:id/activate-pickup` | **Path B:** Reserve FEFO stock & generate signed QR Pickup Slip | Auth (Owner + KYC) |
| `POST /api/appointments`, `GET /api/account/appointments[/:id]` | Request 30-min slot (`>=2d` WIB) & view history | Auth (Owner) |
| `POST /api/appointments/:id/pay`, `POST /api/appointments/:id/cancel-unpaid` | Pay within 24h hold (no coupons, Paid Finality) or cancel unpaid | Auth (Owner) |
| `GET/PATCH /api/doctor/availability`, `GET /api/doctor/chats`, `POST /api/doctor/signature` | Doctor `Online`/`Lembur`/`Offline` (4h cooldown), 5-chat inbox, `.webp` signature | `DOCTOR` |
| `GET/POST /api/doctor/prescriptions`, `POST /api/doctor/prescriptions/:id/void` | Outside-chat multi-item signed E-Prescription issuance & void | `DOCTOR` |
| `GET /api/doctor/calendar`, `POST /api/doctor/appointments/:id/decision`, `POST/DELETE /api/doctor/blocks[/:id]` | Confirm/decline requests, `11:30–13:00` break toggle, manual blocks | `DOCTOR` |
| `GET/POST /api/tickets[/:id]`, `POST /api/tickets/:id/replies` | Support tickets + UU PDP `3 × 24h` Privacy/Data Rights category | Auth (Owner) |
| `GET /api/notifications`, `PATCH /api/notifications/read`, `POST /api/doctors/:id/follow-online` | Categorized notifications & `"Doctor Online"` opt-in | Auth |

### 7.4 Store Dashboard (`[ADMIN]/*` — Uniform `404` Stealth Parity for Non-Staff)
| Method & Path | Purpose | Role Access |
| :--- | :--- | :--- |
| `GET [ADMIN]/overview`, `GET [ADMIN]/notifications` | Role-scoped overview, adaptive KPIs & categorized admin bells | Basic · Manager · Dev |
| `GET/PATCH [ADMIN]/orders[/:id]`, `GET/PATCH [ADMIN]/couriers[/:id]` | Orders ops (no refund routes) & courier tracking/rates | Basic · Manager · Dev |
| `GET [ADMIN]/pickup-slips/lookup`, `POST [ADMIN]/pickup-slips/:id/redeem`, `POST [ADMIN]/pickup-slips/:id/void` | Counter QR/Ref lookup & `FOR UPDATE` redemption (Void: Manager/Dev) | Basic · Manager · Dev |
| `GET/PATCH [ADMIN]/clinical-ops/*`, `GET/PATCH [ADMIN]/tickets[/:id]` | Appointments check-in, **metadata-only** live chat ops, ticket ops | Basic · Manager · Dev |
| `GET/POST/PATCH [ADMIN]/articles[/:id]`, `POST [ADMIN]/articles/:id/publish-action` | `2B` SEO articles (`BASIC_ADMIN` draft/edit only; publish: Manager/Dev) | Basic (draft) · Manager · Dev |
| `GET/POST/PATCH [ADMIN]/products[/:id]`, `GET/POST/PATCH [ADMIN]/products/:id/batches` | BPOM/CPOB products, `>=6m` batches & `<=90d` expiry alerts | Basic (ops) · Manager · Dev |
| `GET/POST/PATCH/DELETE [ADMIN]/master-data/:type[/:id]` | 5 Independent Master Data screens (`409` delete if in use) | Basic (read) · Manager · Dev |
| `GET/POST/PATCH [ADMIN]/coupons[/:id]` | OTC-only coupons (`scope = 'OTC_ONLY'`) | Basic (ops) · Manager · Dev |
| `GET/POST/PATCH [ADMIN]/staff[/:id]`, `POST [ADMIN]/staff/:id/credentials/:type` | Staff provisioning & `.pdf`-only STR/SIP upload (`ADMIN_MANAGER` cannot touch Dev/Manager) | Manager · Dev |
| `GET/POST [ADMIN]/pii-requests`, `GET [ADMIN]/pii-requests/:id/view` | `5A` 15-min single-record reason-coded KTP/face unmasking (no export) | Manager · Dev |
| `GET [ADMIN]/analytics`, `POST [ADMIN]/reports/export`, `GET/POST [ADMIN]/reconciliation-alerts` | PostHog + DB funnels, sanitized CSV/HTML-PDF exports (no PII/chat), late-payment alerts | Manager · Dev |
| `GET [ADMIN]/audit/:domain` | **7 Immutable Audit Logs** (`orders`, `couriers`, `products`, `tickets`, `coupons`, `articles`, `live-chats`) | Manager · Dev |
| `POST [ADMIN]/developer/step-up`, `POST [ADMIN]/developer/inspect`, `GET [ADMIN]/audit/developer-access` | `DEVELOPER` step-up + inline reason-logged chat/KTP view & `developer_access_logs` | **`DEVELOPER` only** |

---

## 8. Security, Cryptography, Media & UU PDP Controls

* **Cryptography:** `argon2` (Argon2id `m=19456, t=2, p=1` min) for passwords & optional 6-digit PINs; `AES-256-GCM` with per-record 96-bit random IV, AAD, and `key_version` for KTP NIK, face confirmation payloads, linked e-wallet tokens, and live chat messages; keyed `HMAC-SHA256` for OTP digests, account-bound KTP matching, and pickup slip QR tags; `Ed25519` for tamper-evident doctor-signed E-Prescriptions.
* **4-Layer Non-Guessable URLs:** 128-bit+ UUIDv4/v7 opaque IDs on all private resources; env-only `ADMIN_ROUTE_PREFIX` isolated from public JS bundles/`robots.txt`/`sitemap.xml`; uniform `404` stealth parity + `Referrer-Policy: no-referrer`; hard server-side AuthN/RBAC/ownership + burst probe rate limits.
* **Media Pipelines:**
  * **Images (`.webp`):** `<= 5 MB`, magic-byte check (JPEG/PNG/WebP only — bans SVG/HTML/polyglots), `sharp` EXIF/GPS strip + `.webp` re-encode, opaque storage key.
  * **Doctor STR & SIP (`.pdf` only):** `<= 5 MB`, `.pdf` extension + `application/pdf` MIME + `%PDF-` magic bytes, rejects `/JavaScript`, `/Launch`, `/OpenAction`, `/EmbeddedFile`, stored outside public webroot, streamed inline to PDF.js `<canvas>`.
* **SSRF & Outbound Guard:** Blocks loopback, RFC1918, `169.254.169.254`, and blind redirects; allowlists only configured SMTP/API host, PostHog host, and Supabase storage host (if enabled).
* **UU PDP Technical Controls:** Versioned consent ledger, `3 × 24h` SLA tracker on `PRIVACY_DATA_RIGHTS_UUPDP` tickets and breach incident records, strict PostHog PII scrubbing, 5-year clinical/order/audit retention & 1-year face-artifact purge sweep.

---

## 9. Environment Variables Registry (Plain Markdown Only — Zero `.env*` Files Committed)

| Variable | Surface | Purpose |
| :--- | :--- | :--- |
| `NODE_ENV` | Both | `development` \| `production` \| `test` |
| `APP_BASE_URL` | Both | Canonical public origin (e.g., `https://clinicfourteens.example`) for SEO canonicals & CORS |
| `BACKEND_INTERNAL_URL` | Frontend | Server-side Next.js rewrite target for `/api/*` same-origin proxy |
| `ADMIN_ROUTE_PREFIX` | Both *(Server-only)* | Non-dictionary hidden Store Dashboard mount path (never `NEXT_PUBLIC_*`) |
| `DATABASE_URL` | Backend | PostgreSQL 16 connection string (local Docker / Supabase Free / Neon Free) |
| `SESSION_SECRET` | Backend | 32-byte+ CSPRNG secret for signed `HttpOnly` session cookies & CSRF tokens |
| `AEAD_MASTER_KEY_V1` | Backend | 32-byte base64 key for `AES-256-GCM` encryption (KTP, face, wallets, chat) |
| `HMAC_PEPPER_KEY` | Backend | 32-byte base64 key for OTP digests, KTP binding hash & QR tags |
| `RX_SIGNING_PRIVATE_KEY_V1` / `RX_SIGNING_PUBLIC_KEY_V1` | Backend | `Ed25519` keypair for tamper-evident doctor-signed E-Prescriptions |
| `MEDIA_STORAGE_DRIVER` | Backend | `local` (Docker volume) \| `supabase` (Supabase Private Storage 1 GB free) |
| `MEDIA_LOCAL_DIR` / `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` | Backend | Private non-public storage path or Supabase private bucket credentials |
| `EMAIL_ADAPTER` | Backend | `mailpit` (local) \| `brevo` \| `resend` |
| `EMAIL_API_KEY` / `EMAIL_FROM_ADDRESS` | Backend | Free-tier SMTP/API key & verified sender address |
| `POSTHOG_API_KEY` / `POSTHOG_HOST` | Both | PostHog Free Tier project key & ingestion host (optional; non-blocking if unset) |
| `INTERNAL_SWEEP_SECRET` | Backend | Shared secret authorizing periodic expiry sweep endpoint (if triggered externally) |

---

## 10. Continuous CI/CD, `< 2 Min` Rollback & Local Parity

* **Local Docker Parity (`devops/compose.local.yaml`):** Runs PostgreSQL 16, Mailpit (local email OTP capture), Fastify 5 backend, and Next.js frontend with zero external paid dependencies.
* **Continuous CI (`.github/workflows/ci.yml`):** Active from `Wave 0B` onward — runs ESLint, dual `tsc --noEmit`, `gitleaks`, OpSec/no-`"sandbox"`/admin-bundle-isolation checks, Vitest unit/integration tests, and Playwright E2E + `axe-core` checks; writes release test reports strictly to `docs/releases/test-reports/vX.Y.Z-TEST-REPORT.md`.
* **Rollback `< 2 Minutes`:** All DB migrations follow **expand-and-contract** backward compatibility so production rollbacks restore the previous immutable build/container image in `< 2 minutes` without destructive down-migrations.