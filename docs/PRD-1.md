# `docs/PRD-1.md` — Clinic Fourteens (Foundation & Module Group A)

- **Volume:** `PRD-1 of 3` (App-Wide Foundation + Module Group A: Public Discovery, Identity & Online Pharmacy)
- **App Category:** Healthcare / Telemedicine & Regulated E-Commerce (Online Pharmacy + Clinical Appointment Booking)
- **Status:** Locked V1.0 Kickoff Baseline (Immutable after Iteration 1)
- **Version:** `1.0.0`
- **Region, Currency & Operating Budget:** Indonesia — IDR (`Rp`), `Asia/Jakarta` (WIB) | **$0/month 100% Free-Cost Target**
- **Linked Specs:** `docs/PRD-1.md`, `docs/PRD-2.md`, `docs/PRD-3.md`, `docs/DESIGN.md`, `docs/Architecture.md`, `docs/Database.md`, `docs/stories.md`, `docs/PLAN-1..3.md` (Gemini-Authored Iteration 1 Waves), `docs/DEPLOY_PLAN.md` (Living Ops Stages 3–4), `docs/releases/`, `docs/releases/test-reports/`
- **Target Pipeline:** Stage 0A -> Iteration 1 Waves (`0B -> 0C -> Stage 1 -> Final Wave` on disposable `wave/*` off `release/v1.0.0`) -> Window A RCs (`wave/*` off chained `release/v1.0.0-rc.x` + `Final Wave`) -> Stage 3 DevOps (`docs/DEPLOY_PLAN.md`) -> Option-A Sequential Double-Field Pre-Master Security Gate (`final-security-gate`: Field 1 `THREAT_MODEL_APP.md` -> Fix FIRST -> Field 2 `THREAT_MODEL_DEVOPS.md` -> Fix) -> Stage 4 Launch (`docs/DEPLOY_PLAN.md`)

---

## 1. Problem Statement, App Category, Market Segments & 6-Part JTBD

### 1.1 Problem Statement & Locked App Category
Indonesian patients routinely split everyday care across disconnected tools: buying over-the-counter medicines from generic marketplaces without clear BPOM/CPOB provenance, messaging doctors over unverified chat apps without structured consultation boundaries, and booking clinic visits manually without real-time doctor slot visibility. Meanwhile, clinics lack a single zero-cost, privacy-hardened platform that protects medical consultation transcripts and government ID (KTP) records while keeping regulated prescription (*Obat Keras*) dispensing disciplined.

**Clinic Fourteens** solves this under the locked category **Healthcare / Telemedicine & Regulated E-Commerce (Online Pharmacy + Clinical Appointment Booking)** by unifying BPOM-verified OTC commerce, paid 15-minute specialist live consultations, cryptographically signed doctor E-Prescriptions (supporting online cart fulfillment or offline clinic pickup with KTP + Face Confirmation), 30-minute in-clinic appointments, and a three-tier role-based Store Dashboard — built to run at **$0/month** with production-grade, demo-safe flows carrying **zero `"sandbox"` labels anywhere in the application**.

### 1.2 Target Market Segments & User Personas
1. **Customers / Patients (Storefront):** Indonesian adults purchasing BPOM-verified *Obat Bebas* and *Obat Bebas Terbatas* medicines, consulting specialist doctors via live chat, fulfilling doctor-signed *Obat Keras* E-Prescriptions, and booking in-clinic appointments.
2. **Specialist Doctors (Storefront + Doctor Mode):** Licensed Indonesian clinicians across 5 initial V1 specialties (*Dokter Umum*, *Penyakit Dalam*, *Anak*, *Kulit & Kelamin*, *THT*) holding valid STR & Clinic Fourteens SIP credentials, managing live chat consultations (max 5 concurrent), outside-chat E-Prescription issuance, and 30-minute clinic schedules while shopping personally on the storefront with a `"Doctor"` badge.
3. **Clinic Operations & Governance Staff (Store Dashboard — 3 Nested Roles, Single Portal):**
   - **`BASIC_ADMIN`:** Fulfillment, courier tracking, counter pickup slip redemption, support ticket handling, product/coupon operational views, and SEO health article drafting.
   - **`ADMIN_MANAGER`:** Full `BASIC_ADMIN` capabilities plus product/coupon authoring, 5 independent Master Data screens, SEO article approval/publishing, staff provisioning (Doctors & Basic Admins), PostHog analytics & operational/financial reports, reason-coded 15-minute PII Requests, and **7 immutable Audit Log views**.
   - **`DEVELOPER`:** Full authority inside the same Store Dashboard (zero standalone portal page), including `ADMIN_MANAGER` account management, inline reason-logged read-only inspection of decrypted Live Chat transcripts/symptom images and raw KTP/face records, and access to all 7 audit logs plus immutable `developer_access_logs`.

### 1.3 Six-Part JTBD Value Proposition

| Dimension | Clinic Fourteens Value Proposition |
| :--- | :--- |
| **Who** | Indonesian patients seeking verified medicines and specialist care, specialist doctors running teleconsultations and clinic hours, and Clinic Fourteens operations managers |
| **Why** | Patients struggle to verify drug provenance (BPOM/CPOB), access licensed doctors quickly for *Obat Keras* prescriptions, or book guaranteed clinic slots; clinics struggle to enforce privacy walls, expiry discipline, and accountability without costly SaaS tools |
| **What before** | Fragmented marketplace orders with opaque batch dates, informal chat consultations without signed prescriptions or slot caps, manual WhatsApp appointment booking, and unprotected sharing of KTP photos |
| **How** | One web application unifying BPOM/CPOB-verified OTC shopping, 15-minute specialist live chat (`5`-chat cap + *lembur*), doctor-signed dual-path E-Prescriptions gated by KTP + Face Confirmation, 30-minute doctor-approved clinic slots, non-downloadable PDF STR/SIP verification, and a 3-tier audited Store Dashboard at $0/month |
| **What after** | Patients verify doctor credentials and drug provenance before buying, receive signed E-Prescriptions safely, and book confirmed slots with clear 24-hour holds; clinics run expiry-aware FEFO pharmacy ops and UU PDP-aligned privacy controls with verifiable audit trails |
| **Alternatives** | Generic e-commerce marketplaces (no clinical triage or doctor-signed E-Prescriptions), fragmented messaging apps (no 5-chat load cap, privacy walls, or audit logs), and walk-in clinic queues (no advance slot visibility) |

### 1.4 Master Module & Continuous FR Index (All 3 Volumes)

| Volume | Module Group | Modules Covered | Continuous FR Range | Core Roles | Planned PLAN Volume |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`docs/PRD-1.md`** *(This File)* | **Group A: Public Discovery, Identity & Online Pharmacy** | **M1** Public Landing, SEO Articles, Doctor Directory & STR/SIP Preview · **M2** Identity, Email OTP, PIN, Devices & Map Addresses · **M3** Online Pharmacy, BPOM/CPOB Catalog, Cart, Signed E-Prescription Cart Unlock, Checkout, Fulfillment & Reviews | `FR-01`..`FR-28` | Guest, Customer/Patient, Doctor *(storefront mode)* | `docs/PLAN-1.md` |
| **`docs/PRD-2.md`** | **Group B: Clinical Care, Doctor Mode & Support** | **M4** 15-Min Specialist Live Chat, Outside-Chat Signed E-Prescription & *Obat Keras* KTP/Face KYC · **M5** 30-Min Clinic Appointments · **M6** Doctor Workspace · **M7** Support Tickets & Categorized Notifications | `FR-29`..`FR-55` | Customer/Patient, Doctor, Staff *(ticket/alert endpoints)* | `docs/PLAN-2.md` |
| **`docs/PRD-3.md`** | **Group C: Store Dashboard Ops & Governance** | **M8** Accordion Store Dashboard, Adaptive KPI Tooltips, Orders/Couriers/Counter Slip Redemption, `2B` SEO Editorial Gate, Products/Batches/90d Alerts, 5 Master Data Screens, OTC Coupons · **M9** Staff Provisioning, `5A` 15-Min PII Requests, PostHog Analytics & Exports, 7+1 Immutable Audit Logs & `DEVELOPER` Full-Authority Inline Audit | `FR-56`..`FR-82` | `BASIC_ADMIN`, `ADMIN_MANAGER`, `DEVELOPER` | `docs/PLAN-3.md` |

### 1.5 Global V1 Success Metrics (SMART OKRs — Measuring "What After")

| Funnel / Objective | Metric | Baseline | V1 Target | How Measured |
| :--- | :--- | :--- | :--- | :--- |
| **F1: Online Pharmacy (OTC)** | Checkout completion rate (Cart -> `PAID` OTC order) | 0% *(greenfield)* | `>= 65%` across UAT & seeded QA journeys | PostHog Free Tier funnel (`cart_view -> checkout_submit -> otc_paid`) + DB order ledger |
| **F2: Teleconsultation & *Obat Keras*** | Live Chat -> Signed E-Prescription -> Fulfillment rate (Path A online OR Path B clinic pickup) | 0% *(greenfield)* | `>= 75%` of issued E-Prescriptions pass KYC & complete within 7 days | PostHog funnel (`chat_paid -> rx_issued -> kyc_passed -> rx_fulfilled`) + `e_prescriptions` status |
| **F3: Clinic Appointments** | Doctor-confirmed appointment payment rate within 24h hold window | 0% *(greenfield)* | `>= 70%` of doctor-confirmed slots reach `CONFIRMED_PAID` before 24h expiry | DB `appointments` transition ratio (`AWAITING_PAYMENT_24H -> CONFIRMED_PAID`) |
| **Clinical & Pharmacy Integrity** | Concurrent oversell / over-cap / unauthorized access incidents | N/A | `0` oversold FEFO batches, `0` `>5/5` doctor chats, `0` double-redeemed E-Prescriptions, `0` raw PII/chat leaks | Automated integration & E2E concurrency/security suite (`docs/releases/test-reports/`) |
| **Operational & Privacy SLA** | Data-rights / support ticket first response & 90-day batch expiry visibility | N/A | `100%` of batches `<=90d` surfaced in Admin alerts; `100%` of UU PDP rights tickets tracked within `3 × 24h` SLA | Admin KPI strip + Support Ticket SLA counter + audit logs |

---

## 2. Global Scope Boundaries

### 2.1 In-Scope (V1)
- **Public & SEO Surface:** Clinic Fourteens landing page, featured medicine/disease categories, specialist doctor directory across 5 V1 specialties, published SEO health articles, app usage guide & FAQ, and dedicated new-tab view-only `.pdf` STR/SIP credential previews.
- **Customer & Doctor Storefront Account:** Email verification code registration and password reset, optional Argon2id login PIN toggle, active/tracked login device management with revocation, profile editing, primary/secondary addresses with free OpenStreetMap/Leaflet map pinpoint and notes, `"Doctor"` storefront badge when doctors shop personally.
- **Online Pharmacy & Dual-Path *Obat Keras*:** BPOM 15-character NIE validation & badge, CPOB certificate reference, batch/lot (`LOT-YYYYMM-XXXX`) FEFO allocation & `>= 6 month` shelf-life enforcement, *Golongan Obat* gating (*Obat Bebas*, *Obat Bebas Terbatas*, *Obat Keras* with Add-to-Cart disabled publicly), wishlist, quick-button filters, doctor-signed E-Prescription unlocking **Path A (Online Cart & Checkout)** OR **Path B (Offline Clinic Pickup Slip QR + Ref ID)** — both gated by fresh 16-digit KTP NIK re-entry + Face Confirmation bound to the account, demo-safe payment methods (OVO, GoPay, DANA wallet linking + QRIS + BCA/Mandiri/BNI/BRI VA + Credit/Debit Card) with swappable provider logo asset slots, nationwide regular/instant/same-day/clinic self-pickup shipping, OTC-only single-coupon support, order progress tracking, and post-completion reviews.
- **Clinical Care & Doctor Workspace (`PRD-2.md`):** 15-minute specialist live chat (`Wrap-Up` -> dual-agreement close + 24h auto-close safety valve, 5-active-chat hard cap releasing slot on doctor close confirm, `09:00–16:00` + *lembur* at normal fee, `11:30–13:00` break toggle, text + `.webp` symptom images), outside-chat multi-item signed E-Prescription issuance, 30-minute clinic appointments (`>= 2 days` ahead, doctor confirm -> 24h payment hold), doctor live calendar & manual slot/date blocking, support tickets with progress bar (including UU PDP Privacy/Data Rights category), and categorized notifications (`Doctor Online` with 4h cooldown).
- **3-Tier Accordion Store Dashboard & Governance (`PRD-3.md`):** Collapsible categorized accordion navigation, adaptive 3–4 card top KPI strips with `(i)` tooltips on every page, `BASIC_ADMIN` vs. `ADMIN_MANAGER` vs. `DEVELOPER` (full authority inside the same portal), counter slip redemption, `2B` SEO article approval workflow, 5 independent Master Data screens, PostHog Free Tier analytics & CSV/HTML-PDF exports, `5A` 15-minute single-record PII Request workflow, 7 Admin Manager-only immutable Audit Logs + `developer_access_logs`, and UU PDP-aligned technical controls.
- **Strict Paid Finality & Zero `"sandbox"` Rule:** Once `PAID`, zero cancellation or refund flows exist for money, OTC orders, Live Chats, or Clinic Appointments; zero UI labels, badges, buttons, or copy ever display `"sandbox"`.

### 2.2 Out-of-Scope (Deferred to V2)
- Live commercial settlement APIs with real Indonesian payment gateways (Midtrans/Xendit) and real e-wallet OAuth billing.
- Live third-party courier airway-bill booking/webhook dispatch (JNE/GoSend/GrabExpress production contracts).
- Legally certified PSrE digital signature provider integration (UU ITE) and formal Kemenkes/BPOM PSEF pharmacy licensing workflows.
- Optional *Obat Wajib Apotek* (`OWA`) pharmacist-dispensable *Obat Keras* sub-classification.
- Video or audio teleconsultation calls, multi-branch physical clinic locations, BPJS Kesehatan/insurance claims, multi-coupon stacking, loyalty points, and native iOS/Android apps.

### 2.3 Explicit Non-Goals (Never Build)
- **Zero `"sandbox"` UI copy:** Never render `"sandbox"`, `"mock payment"`, or `"fake KYC"` labels in user-facing UI, badges, buttons, or API messages.
- **Zero Post-Payment Refunds or Cancellations:** Never add refund buttons, return/refund ledgers, or self-cancel actions on `PAID` OTC orders, `PAID` Live Chats, or `CONFIRMED_PAID` Clinic Appointments.
- **Zero Direct Doctor–Patient Payment or In-Chat Appointment Booking:** Never build payment agreements between doctors and patients or embed appointment booking/payment cards inside the live chat stream.
- **Zero Standalone Developer Portal Page:** Never create a separate Developer web application or parallel dashboard layout outside the Store Dashboard.
- **Zero Raw Download/Export for STR/SIP or PII:** Never expose raw downloadable `.pdf` links for doctor STR/SIP previews or CSV/PDF/image exports for KTP/face verification records or live chat transcripts.
- **Zero Coupons on Clinical Services or *Obat Keras*:** Never permit coupons to discount Live Chats, Clinic Appointments, or *Obat Keras* line items.
- **Zero Basic Admin Access to Sensitive Audits/Vaults:** Never allow `BASIC_ADMIN` to view any of the 7 Audit Logs, PII Requests, KTP/face data, or Live Chat content.
- **Zero Restricted Files on GitHub `master`:** Never commit or push `.worktrees/`, `.env`, `.env*` (including `.env.example`), `docs/THREAT_MODEL_*.md`, `.agents/rules/`, `CHANGELOG.md`, or local dev test files.

---

## 3. Master User Roles & Permissions Matrix

All privileged Store Dashboard routes mount under env-configured `[ADMIN_ROUTE_PREFIX]` (banning `/admin`, `/staff`, `/cms`, `/backoffice`, `/api/admin`). Unauthenticated or unauthorized direct-URL probes to `[ADMIN_ROUTE_PREFIX]/*` or non-owned opaque resource IDs return **uniform `404 Not Found` stealth parity** (`Referrer-Policy: no-referrer`), whereas unauthenticated calls to standard customer storefront routes redirect to login (`401` on API) and role-mismatched authenticated calls to known shared endpoints return `403` (or `404` on ownership mismatch).

| Capability Domain | Guest | Customer / Patient | Doctor | `BASIC_ADMIN` | `ADMIN_MANAGER` | `DEVELOPER` *(Same Dashboard)* |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Public Landing, Catalog, Published SEO Articles, FAQ, Doctor Directory | Read | Read | Read | Read | Read | Read |
| New-Tab View-Only `.pdf` STR/SIP Preview | View-only | View-only | View-only | View-only | View-only | View-only |
| Account Auth (Email OTP, Optional PIN, Devices, Profile, Map Addresses) | Register / Login | Own full | Own full *(provisioned)* | Own auth/devices | Own auth/devices | Own auth/devices *(step-up enforced)* |
| OTC Shopping (Cart, Wishlist, E-Wallet Link, Checkout, Tracking, Reviews) | Browse only (`401` on mutate) | Own full | Own full (`"Doctor"` badge) | Denied (`404` storefront ops) | Denied | Full authority |
| Signed E-Prescription Fulfillment (Path A Cart OR Path B Pickup Slip + KYC) | Denied (`401`) | Own only (`404` others) | Issue outside chat (own consults) | Counter Path B redeem only | Counter redeem / void | Full authority |
| Live Chat Messages & `.webp` Symptom Images | Denied (`401`) | Own sessions (`404` others) | Assigned sessions (`<=5` active) | **Denied** (`404`) | **Metadata only** (`403`/`404` bodies) | **Read-only decrypted** *(inline reason -> `developer_access_logs`)* |
| 30-Min Clinic Appointments | Browse doctor slots | Request & pay own | Confirm/decline, break & blocks | Ops status view / check-in | Ops status view / check-in | Full authority |
| Store Dashboard (`[ADMIN_ROUTE_PREFIX]/*`): Orders, Couriers, Tickets, Ops | Uniform `404` | Uniform `404` | Uniform `404` | Full ops | Full ops + override | Full authority |
| Products, Batches (90d Alerts), Coupons (OTC Only) | Uniform `404` | Uniform `404` | Uniform `404` | View & stock/ops edits | Full CRUD | Full authority |
| 5 Independent Master Data Screens | Uniform `404` | Uniform `404` | Uniform `404` | Read-only lookup | Full CRUD | Full authority |
| SEO Health Articles (`2B`) | Published only | Published only | Published only | Draft & edit only | Approve, publish, unpublish, archive | Full authority |
| Staff Management | Uniform `404` | Uniform `404` | Uniform `404` | Denied (`403`) | Doctors & Basic Admins | Doctors, Basic Admins & Admin Managers |
| PostHog Analytics & CSV/HTML-PDF Reports *(Zero PII/Chat)* | Uniform `404` | Uniform `404` | Uniform `404` | Denied (`403`) | View & export | View & export |
| Raw KTP 16-Digit NIK & Face Confirmation Vault | Uniform `404` | Submit & re-enter own | Denied (`403`) | Denied (`403`) | **15-min single-record view** via PII Request (`5A`, no export) | **Same-page full view** *(inline reason -> `developer_access_logs`)* |
| **7 Admin Audit Logs** *(Orders, Couriers, Products, Tickets, Coupons, SEO Articles, Live Chat Metadata)* + `developer_access_logs` | Uniform `404` | Uniform `404` | Uniform `404` | Denied (`403`) | View-only (7 logs; immutable) | View-only (all 7 + `developer_access_logs`; immutable `INSERT`-only DB) |

---

## 4. Core User Journeys — Module Group A (1:1 Playwright POM Mapping)

1. **J1 — Public Trust Verification & Discovery (`LandingPage -> DoctorDirectoryPage -> DoctorProfilePage -> CredentialPreviewTab`):** Guest reviews Clinic Fourteens overview, reads a published SEO health article (`ArticleDetailPage`), browses specialists by specialty, clicks `"Preview STR"` / `"Preview SIP"`, and verifies the doctor's official `.pdf` credential in a dedicated new tab (`PDF.js <canvas>` watermarked view with zero download/print controls).
2. **J2 — Secure Registration, Optional PIN & Map-Pinned Address (`RegisterPage -> EmailOtpVerifyPage -> AccountSecurityPage -> AddressBookPage`):** New customer registers with email verification code, optionally enables login PIN (`Argon2id`), inspects active tracked login devices, and saves a primary + secondary Indonesian address with an OpenStreetMap/Leaflet draggable pin and delivery notes.
3. **J3 — OTC Pharmacy Discovery, BPOM/CPOB Inspection & Paid-Finality Checkout (`CatalogPage -> ProductDetailPage -> CartPage -> CheckoutPage -> PaymentModal -> OrderDetailPage -> ReviewModal`):** Customer filters by disease/medicine category, inspects BPOM 15-char NIE badge, CPOB reference, origin, and symptoms on an *Obat Bebas Terbatas* product, adds to cart, links an e-wallet (OVO/GoPay/DANA) or selects QRIS/VA/Card, applies 1 OTC coupon, confirms the double-confirmation modal (acknowledging paid finality), completes demo-safe payment, tracks order status to `COMPLETED`, and submits a verified product review.
4. **J4 — *Obat Keras* Discovery Guard & Signed E-Prescription Path A Online Fulfillment (`ProductDetailPage -> PrescriptionDetailPage -> KycVerificationModal -> CartPage -> CheckoutPage -> OrderDetailPage`):** Customer views an *Obat Keras* medicine (seeing Add-to-Cart disabled with prescription-medicine guidance), later opens a doctor-signed E-Prescription from their account, completes fresh 16-digit KTP NIK re-entry + Face Confirmation (account-bound), adds the exact prescribed item(s) to cart (with any OTC coupon applying strictly to companion OTC lines), completes checkout, and transitions the E-Prescription atomically to `CONSUMED_ONLINE`.
5. **J5 — Doctor Personal Storefront Purchase (`LoginPage -> CatalogPage -> CheckoutPage`):** Authenticated doctor shops for personal OTC items on the shared storefront displaying their `"Doctor"` account badge while keeping Doctor Workspace access one click away.

---

## 5. Functional Requirements — Module Group A (`FR-01`..`FR-28`)

### M1. Public Landing, SEO Health Articles, Doctor Directory & STR/SIP Preview (`FR-01`..`FR-07`)

#### `FR-01` Public Landing Page & Service Overview (`P0`)
- **Actors:** Guest, Customer/Patient, Doctor
- **Inputs & Validation:** Read-only public route (`/`). Loads published featured categories, top-rated OTC products, featured specialist doctors, and latest published SEO health articles.
- **Business Rules:** Explains Clinic Fourteens' 3 pillars (BPOM-verified online pharmacy, 15-minute specialist live chat, 30-minute clinic appointments) with clear primary CTAs; never exposes `[ADMIN_ROUTE_PREFIX]` links or `"sandbox"` copy.
- **Acceptance Criteria:**
  - **Given** a visitor opens `/`, **When** initial data finishes loading, **Then** hero messaging, featured disease/medicine categories, specialist highlights, published SEO article cards, and guidance/FAQ navigation render within LCP `< 2.0s` and CLS `< 0.05`.
  - **Given** an unauthenticated visitor clicks a protected CTA (e.g., Cart checkout or Book Appointment), **When** navigation triggers, **Then** the user is routed to login with a safe relative return URL.

#### `FR-02` Complete App Usage Guidance & Searchable FAQ Center (`P1`)
- **Actors:** Guest, Customer/Patient, Doctor
- **Inputs & Validation:** Keyword search input (`<= 100` chars, trimmed) and topic filter pills (`Pharmacy & BPOM`, `Obat Keras & E-Prescription`, `Live Chat`, `Clinic Appointments`, `Payments & Paid Finality`, `Privacy & UU PDP`).
- **Business Rules:** Explicitly documents paid finality (no cancellation/refund once paid), 15-minute live chat rules, 30-minute clinic appointment rules (`>= 2 days` advance), KTP + Face Confirmation purpose under UU PDP, and non-downloadable doctor STR/SIP verification.
- **Acceptance Criteria:**
  - **Given** a user opens `/guide` or `/faq` and selects `"Obat Keras & E-Prescription"`, **When** results filter, **Then** only matching accordion items render and expand cleanly via keyboard and pointer.

#### `FR-03` Public SEO Health Articles Index & Editorial Detail Pages (`P0`)
- **Actors:** Guest, Customer/Patient, Doctor
- **Inputs & Validation:** Route `/articles` (paginated, max 24/page, category filter + search) and `/articles/:slug` (SEO-friendly slug, lowercase alphanumeric + hyphens).
- **Business Rules:** Strictly queries `status = 'PUBLISHED'` articles only (`DRAFT`, `PENDING_REVIEW`, `UNPUBLISHED`, `ARCHIVED` return `404`). Renders server-sanitized HTML body, cover `.webp` image, author/reviewer medical attribution, publish/update date (`WIB`), reading time, meta title/description, canonical `<link>`, Open Graph tags, and JSON-LD `Article` schema. Included in public `sitemap.xml` (while `[ADMIN_ROUTE_PREFIX]` is strictly excluded).
- **Acceptance Criteria:**
  - **Given** an article is `PUBLISHED`, **When** a visitor opens `/articles/:slug`, **Then** sanitized article content, `.webp` cover, and structured SEO metadata render with zero raw `<script>` execution.
  - **Given** an article is in `DRAFT` or `PENDING_REVIEW`, **When** a guest or customer visits `/articles/:slug`, **Then** the server returns uniform `404 Not Found`.

#### `FR-04` Public Specialist Doctor Directory & Live Availability Status (`P0`)
- **Actors:** Guest, Customer/Patient, Doctor
- **Inputs & Validation:** Specialty filter (5 V1 specialties from Master Data: *Dokter Umum*, *Penyakit Dalam*, *Anak*, *Kulit & Kelamin*, *THT*), availability filter (`Online`, `Lembur`, `All`), and name search (`<= 100` chars).
- **Business Rules:** Displays doctor avatar (`.webp`), specialty, general consultation fee (`Rp`), discounted *Obat Keras* consultation fee (`Rp`), STR/SIP verified indicators, and real-time live chat status pill: **`Online`** (`09:00–16:00`, `< 5` active chats), **`Online (Lembur)`** (outside `09:00–16:00`, `< 5` active chats, normal fee), **`Busy`** (`5/5` active chats — live chat CTA disabled), or **`Offline`**. Never exposes sequential database IDs in profile links (128-bit+ opaque IDs only).
- **Acceptance Criteria:**
  - **Given** a doctor currently holds `5/5` active live chats, **When** a customer views `/doctors`, **Then** the doctor card displays the `"Busy"` badge and disables starting a new live chat while keeping `"Notify When Online"` and clinic appointment viewing accessible.

#### `FR-05` Doctor Public Profile & Credential Metadata Display (`P0`)
- **Actors:** Guest, Customer/Patient, Doctor
- **Inputs & Validation:** Route `/doctors/:opaqueDoctorId`.
- **Business Rules:** Displays biography, specialty, STR 16-digit registration number (labeled **`Valid Seumur Hidup`**), Clinic Fourteens SIP number with 5-year validity dates, regular hours (`09:00–16:00` WIB), break window status (`11:30–13:00`), normal & *Obat Keras* chat fees (`Rp`), clinic appointment fee (`Rp`), and two action links: **"Preview STR"** and **"Preview SIP"** opening in a dedicated new tab (`target="_blank" rel="noopener noreferrer"`).
- **Acceptance Criteria:**
  - **Given** a valid active doctor opaque ID, **When** a visitor opens `/doctors/:opaqueDoctorId`, **Then** exact STR (`Valid Seumur Hidup`) and Clinic Fourteens SIP validity metadata render alongside links to the dedicated preview pages.
  - **Given** a deactivated or unknown opaque doctor ID, **When** requested, **Then** the server returns `404 Not Found`.

#### `FR-06` Dedicated New-Tab Non-Downloadable `.pdf` Preview for Doctor STR & SIP (`P0`)
- **Actors:** Guest, Customer/Patient, Doctor, Staff
- **Inputs & Validation:** Route `/doctors/:opaqueDoctorId/credentials/:type` where `:type` is strictly `str` or `sip`.
- **Business Rules:** Opens in a sole new browser tab rendering the stored `.pdf` through an embedded open-source **PDF.js `<canvas>` viewer** (never linking directly to the raw `.pdf` URL so browser built-in PDF Download/Print buttons never appear). Streamed via a short-lived signed server endpoint returning `Content-Disposition: inline`, `Cache-Control: no-store, private`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`, rate-limited per IP. Overlays a dynamic diagonal watermark (`"Clinic Fourteens — Verification Preview Only — <WIB timestamp>"`) on every page, disables toolbar download/export/print controls, disables right-click/drag/selection, hides content under `@media print`, and intercepts `Ctrl+S` / `Ctrl+P`.
- **Acceptance Criteria:**
  - **Given** a user clicks `"Preview STR"` on a doctor's profile, **When** the new tab opens, **Then** the PDF pages render on `<canvas>` with the diagonal verification watermark, zero download/export/print buttons, `Cache-Control: no-store`, and `Referrer-Policy: no-referrer`.
  - **Given** a user attempts to fetch the private storage key directly without a valid short-lived viewer token, **When** the request hits the server, **Then** the server returns `404 Not Found`.

#### `FR-07` Provider Logo Asset Slots & Zero-`"sandbox"` Brand Integrity (`P1`)
- **Actors:** Guest, Customer/Patient, Doctor
- **Inputs & Validation:** Static registry mapping Indonesian payment providers (`OVO`, `GoPay`, `DANA`, `QRIS`, `BCA`, `Mandiri`, `BNI`, `BRI`, `Visa/Mastercard`) and courier tiers (`Regular`, `Instant`, `Same-Day`, `Clinic Self-Pickup`) to dedicated static asset paths.
- **Business Rules:** Renders authentic provider logos from static slots when present and falls back cleanly to crisp branded monochrome/semantic vector badges without broken image icons before custom logos are dropped in. Automated lint/test guard fails if any user-facing string contains `"sandbox"`.
- **Acceptance Criteria:**
  - **Given** a provider logo file is absent or added later at its mapped slot path, **When** Checkout or Wallet Linking renders, **Then** the UI displays either the crisp fallback badge or the dropped-in logo cleanly with zero layout shift and zero `"sandbox"` copy.

---

### M2. Identity, Auth Security, Profile & Addresses (`FR-08`..`FR-14`)

#### `FR-08` Customer Registration With Email Verification Code (OTP) & UU PDP Consent (`P0`)
- **Actors:** Guest
- **Inputs & Validation:** Full name (`2–100` chars), valid normalized email (unique), Indonesian phone number (`+62`/`08`, `10–15` digits), password (`>= 10` chars, mixed case + number), explicit UU PDP Privacy Policy & Terms consent checkbox (plus adult/guardian confirmation notice per UU PDP Pasal 25), and 6-digit email OTP verification.
- **Business Rules:** Password hashed strictly with **Argon2id** (`m=19456`, `t=2`, `p=1` min). Generates CSPRNG 6-digit OTP stored as `HMAC-SHA256` digest with **10-minute TTL**, max **5 verification attempts**, and **60-second resend cooldown**; delivered via swappable `$0` free-tier SMTP/API or local mail capture adapter backed by `email_outbox` retries. Records immutable consent version & timestamp.
- **Acceptance Criteria:**
  - **Given** a guest submits valid registration fields and accepts UU PDP consent, **When** they enter the valid 6-digit email OTP within 10 minutes, **Then** their account activates, Argon2id password hash and consent timestamp persist, and an `HttpOnly`/`Secure`/`SameSite=Lax` session starts.
  - **Given** a user enters 5 invalid OTP codes, **When** the 5th attempt fails, **Then** the OTP invalidates immediately and requires a rate-limited fresh code.

#### `FR-09` Email/Password Login & Password Reset via Email Verification Code (`P0`)
- **Actors:** Guest, Customer/Patient, Doctor, Staff
- **Inputs & Validation:** Login: email + password. Reset: email -> 6-digit email verification code -> new password (`>= 10` chars) + confirm password.
- **Business Rules:** Uniform generic error message on invalid login (`"Invalid email or password"`) and uniform response on forgot-password requests to prevent email enumeration. Doctor and Admin accounts provisioned by `ADMIN_MANAGER`/`DEVELOPER` use the same email verification code flow to initialize or reset their passwords. Password reset revokes all existing login device sessions except the active reset session (if logged in) and triggers a CRUD double-confirmation modal before committing.
- **Acceptance Criteria:**
  - **Given** a provisioned doctor or existing customer completes email OTP password reset and confirms the double-confirmation dialog, **When** reset succeeds, **Then** the new Argon2id hash saves, prior tracked device sessions are invalidated, and old passwords fail login.

#### `FR-10` Optional Manual Login PIN Toggle & Protected PIN Sign-In (`P0`)
- **Actors:** Customer/Patient, Doctor
- **Inputs & Validation:** 6-digit numeric PIN (`^\d{6}$`); requires current password verification to enable, change, or disable; **mandatory CRUD double-confirmation modal** before applying toggle or change.
- **Business Rules:** PIN is hashed separately using **Argon2id** (never stored plaintext or compared directly to password). Once enabled on a recognized/trusted device, subsequent quick logins accept email + 6-digit PIN. Enforces strict brute-force protection: **5 consecutive failed PIN attempts** lock PIN login for 30 minutes and force full email + password authentication.
- **Acceptance Criteria:**
  - **Given** a logged-in customer verifies their password, enters a 6-digit PIN, and confirms the double-confirmation dialog, **When** they return on that device, **Then** they can authenticate with their 6-digit PIN.
  - **Given** 5 consecutive wrong PIN entries occur, **When** a 6th PIN attempt is submitted, **Then** PIN auth returns a rate-limit/lockout error and prompts full password login.

#### `FR-11` Tracked Active Login Devices & Remote Session Revocation (`P0`)
- **Actors:** Customer/Patient, Doctor, Staff
- **Inputs & Validation:** Read list of active/recent sessions; actions `"Sign Out This Device"` (single session opaque ID) or `"Sign Out All Other Devices"`, both gated by **CRUD double-confirmation modal**.
- **Business Rules:** Each login records device/browser user-agent summary, masked IP address, approximate login timestamp (`WIB`), last-active timestamp, and `"Current Device"` badge. Revoking a device deletes/blacklists its server-side session token immediately so subsequent requests from that device fail with `401`.
- **Acceptance Criteria:**
  - **Given** a user is signed in on two browsers and revokes the second session via double confirmation, **When** the second browser issues any authenticated API request, **Then** the server rejects it immediately with `401 Unauthorized`.

#### `FR-12` Profile Management, Avatar `.webp` Upload & `"Doctor"` Storefront Badge (`P0`)
- **Actors:** Customer/Patient, Doctor
- **Inputs & Validation:** Editable fields: full name, phone number, date of birth, optional avatar image upload (`<= 5 MB`, JPEG/PNG/WebP only); **CRUD double-confirmation modal** before saving updates.
- **Business Rules:** Avatar upload runs through the server-side `.webp` pipeline (magic-byte check rejecting SVG/HTML, EXIF strip, `.webp` conversion). BOPLA input DTO strictly rejects tampering with `role`, `kyc_status`, or `doctor_badge`. Authenticated doctors browsing the storefront automatically display a verified **`"Doctor"`** account badge in the header/profile and carry a quick switch link to **Doctor Workspace**.
- **Acceptance Criteria:**
  - **Given** a customer uploads a `.png` avatar and confirms the Update dialog, **When** saved, **Then** the file stores as EXIF-stripped `.webp` and updates immediately; uploading a renamed `.svg` fails closed with `422`.
  - **Given** an authenticated Doctor opens the storefront, **When** the navbar and profile render, **Then** the `"Doctor"` badge is visible and attempting to submit `role: "ADMIN_MANAGER"` in a profile `PATCH` is rejected by BOPLA validation.

#### `FR-13` Primary & Secondary Addresses With OpenStreetMap/Leaflet Pinpoint & Notes (`P0`)
- **Actors:** Customer/Patient, Doctor *(storefront mode)*
- **Inputs & Validation:** Label (`Home`, `Office`, custom `<= 40` chars), recipient name, recipient phone, province/city/district/postal code (5 digits), full street address (`10–300` chars), draggable map pinpoint (`latitude`, `longitude` validated within Indonesia bounds `-11.0..6.2`, `95.0..141.0`), mandatory/optional courier **address notes** (`<= 200` chars, e.g., gate color, landmark), and `is_primary` toggle. **CRUD double-confirmation modal** on Create, Update, and Delete.
- **Business Rules:** Uses **$0 OpenStreetMap + Leaflet** interactive map; if tile servers are slow or unreachable, falls back gracefully to a clean grid + manual coordinate/address form without blocking saves. Exactly 1 address may be marked `Primary` (promoting a secondary address demotes the previous primary atomically); deleting the primary auto-promotes the next available address or leaves an empty state.
- **Acceptance Criteria:**
  - **Given** a customer drops a pin on the Leaflet map, enters address notes, and confirms Create, **When** saved, **Then** coordinates and notes persist and appear selectable at checkout.
  - **Given** a customer submits an Update or Delete on an address, **When** clicked, **Then** a double-confirmation modal summarizes the address label before sending the mutation.

#### `FR-14` Demo-Safe Indonesian E-Wallet Linking (OVO, GoPay, DANA) (`P0`)
- **Actors:** Customer/Patient, Doctor *(storefront mode)*
- **Inputs & Validation:** Provider enum (`OVO | GOPAY | DANA`), Indonesian mobile number (`+62`/`08`), and demo-safe 6-digit verification code step; **CRUD double-confirmation modal** on Link and Unlink.
- **Business Rules:** Stored behind a swappable DIP payment adapter with **zero `"sandbox"` copy**. Generated realistic wallet token is encrypted at rest with **AEAD (`AES-256-GCM`/`ChaCha20-Poly1305`)**; API responses return only masked phone (`0812****890`) and provider logo slot. Unlinking deletes the encrypted token immediately.
- **Acceptance Criteria:**
  - **Given** a customer completes OVO linking and confirms the modal, **When** they open Checkout, **Then** OVO appears as a one-click linked payment method showing only the masked number while the DB stores AEAD ciphertext.

---

### M3. Online Pharmacy, BPOM/CPOB Catalog, Cart, E-Prescription Unlock, Checkout & Reviews (`FR-15`..`FR-28`)

#### `FR-15` Pharmacy Catalog Browsing, Search & Quick-Button Filters (`P0`)
- **Actors:** Guest, Customer/Patient, Doctor
- **Inputs & Validation:** Search query (`<= 100` chars across brand, generic name, active ingredient, target symptoms, BPOM NIE), quick-button filter chips (disease/medicine categories, *Golongan Obat* [`Obat Bebas`, `Obat Bebas Terbatas`, `Obat Keras`], dosage form, in-stock toggle), price range (`Rp`), sort (`Relevance`, `Price Low–High`, `Price High–Low`, `Top Rated`), pagination (`max 24/page`).
- **Business Rules:** Displays medicine `.webp` photo, IDR price (`Rp` with `tabular-nums`), *Golongan Obat* indicator dot (**Green** = *Obat Bebas*, **Blue** = *Obat Bebas Terbatas*, **Red with `"K"`** = *Obat Keras*), BPOM Verified badge, and available unexpired FEFO stock state.
- **Acceptance Criteria:**
  - **Given** a shopper clicks the `"Demam & Nyeri"` quick filter and `"Obat Bebas"` chip, **When** results load, **Then** only matching published medicines appear with Green-dot badges and accurate IDR prices.

#### `FR-16` Product Detail Page: BPOM NIE, CPOB, Manufacturing Origin & Clinical Fields (`P0`)
- **Actors:** Guest, Customer/Patient, Doctor
- **Inputs & Validation:** Route `/pharmacy/:slug`.
- **Business Rules:** Displays full provenance and clinical disclosure:
  - **15-character BPOM NIE** (`[D/G][B/T/K][L/I][YY][MMM][PPP][DD][S][P]`), **BPOM Verified** badge, issue date, and validity period.
  - **Manufacturer & Facility** linked from Master Data (e.g., `PT Kalbe Farma Tbk — Bekasi, Indonesia`) + **CPOB** certificate reference (e.g., `CPOB-ID-2025-0414`).
  - **Earliest Active Unexpired Batch/Lot** (`LOT-YYYYMM-XXXX`), manufacture date, and expiry date (`>= 6 months` after manufacture date; expired batches excluded).
  - **Clinical & Handling Sections:** Active ingredients with strength, indications (*best used for*), target symptoms, dosage & administration, contraindications, side effects, and storage conditions.
  - ***Obat Bebas Terbatas* (Blue dot):** Renders a prominent warning & dosage callout banner.
- **Acceptance Criteria:**
  - **Given** a visitor opens an *Obat Bebas Terbatas* product page, **When** rendered, **Then** the 15-char BPOM NIE, CPOB certificate, manufacturer origin, earliest valid batch/expiry, all 7 clinical fields, and the Blue-dot warning/dosage box are all visible.

#### `FR-17` *Obat Keras* Public Gating & Discounted Specialist Chat Handoff (`P0`)
- **Actors:** Guest, Customer/Patient, Doctor
- **Inputs & Validation:** Product detail page where `drug_classification = 'OBAT_KERAS'`.
- **Business Rules:** Medicine remains publicly searchable and viewable with full BPOM/CPOB/clinical specs and a Red-dot `"K"` badge plus clear educational copy: *"Prescription Medicine (Obat Keras) — Legitimate healing medicine widely available at licensed pharmacies, requiring a doctor's recommendation/prescription before pickup or checkout."* **Add to Cart button is strictly disabled on the public page** (and rejected server-side with `403`/`422` if called directly without a signed E-Prescription). Primary CTA displays **"Consult Specialist (Discounted Rate)"** listing recommended specialists matching the medicine's mapped specialization(s), routing directly into the discounted medicine-specific Live Chat flow (`PRD-2.md` `FR-29`).
- **Acceptance Criteria:**
  - **Given** any shopper views an *Obat Keras* product without a signed E-Prescription, **When** the page loads, **Then** Add to Cart is disabled, the Red `"K"` badge + prescription guidance show, and clicking the CTA lists matching specialists at their discounted medicine-consult fee.
  - **Given** a forged API call tries `POST /api/cart/items` with an *Obat Keras* `product_id` and no valid `prescription_id`, **When** processed, **Then** the server rejects it with `403/422` and adds zero cart items.

#### `FR-18` Wishlist Management (`P1`)
- **Actors:** Customer/Patient, Doctor *(storefront mode)*
- **Inputs & Validation:** Toggle/remove opaque `product_id` on `/account/wishlist`; removing an item via wishlist page uses **CRUD double-confirmation modal** (or quick-heart toggle on cards with clear undo/confirm feedback; bulk remove strictly double-confirmed).
- **Business Rules:** Customers can wishlist OTC and *Obat Keras* items for reference; `"Move to Cart"` is enabled solely for in-stock OTC items (disabled for *Obat Keras*).
- **Acceptance Criteria:**
  - **Given** a logged-in customer bookmarks both an OTC item and an *Obat Keras* item, **When** they open `/account/wishlist`, **Then** both appear with live stock/badge states and `"Move to Cart"` is enabled only on the OTC item.

#### `FR-19` Shopping Cart Management (OTC Items & Stock Validation) (`P0`)
- **Actors:** Customer/Patient, Doctor *(storefront mode)*
- **Inputs & Validation:** `product_id`, `quantity` (`1..max_per_order`, bounded by live unexpired FEFO stock); **CRUD double-confirmation modal** on item removal or cart clear.
- **Business Rules:** Persisted server-side per authenticated account; recalculates line subtotals and total in IDR (`Rp`) exclusively on the server using current catalog prices and unexpired batch stock (`expiry_date > today_wib`). Flags items whose stock dropped or expired before checkout.
- **Acceptance Criteria:**
  - **Given** a product has `3` unexpired FEFO units left, **When** a shopper attempts to set cart quantity to `5`, **Then** the server caps/rejects with a clear validation message showing `3` available.

#### `FR-20` Signed E-Prescription Path A — Unlocking Prescribed *Obat Keras* Into Online Cart (`P0`)
- **Actors:** Customer/Patient, Doctor *(storefront mode)*
- **Inputs & Validation:** Opaque `prescription_id` (signed by a licensed doctor in `PRD-2.md`), fresh **16-digit KTP NIK re-entry + Face Confirmation** completion token (reusing the account-bound KYC gate specified in `PRD-2.md` `FR-35`).
- **Business Rules:**
  - Available ONLY when `e_prescription.status = 'ISSUED_SIGNED'`, `expires_at > now()` (7-day window), cryptographic signature (`Ed25519` / `HMAC-SHA256`) verifies against the immutable snapshot (doctor STR/SIP, patient ID, line items, exact quantities), and the prescription has **not** already been used for Path B Offline Pickup (`REDEEMED_OFFLINE` / `ACTIVE_PICKUP`).
  - Patient must pass fresh **KTP NIK re-entry + Face Confirmation** before prescribed *Obat Keras* items can complete checkout.
  - Prescribed *Obat Keras* quantities in cart are **locked** (`<= prescribed_qty`, cannot be increased above doctor's signed quantity and cannot be added by another user).
  - Supports **Path A** (online checkout with courier or Clinic Self-Pickup) strictly mutually exclusive with **Path B** (Offline Pickup Slip).
- **Acceptance Criteria:**
  - **Given** a patient holds a valid doctor-signed E-Prescription for `1x Amoxicillin 500mg` and completes KTP + Face Confirmation, **When** they click `"Add Prescribed Items to Cart"`, **Then** the item enters their cart with quantity locked at `1` and an E-Prescription badge showing doctor name, STR, and SIP snapshot.
  - **Given** a patient attempts to increase prescribed *Obat Keras* quantity from `1` to `2` or use another user's `prescription_id`, **When** sent to the API, **Then** the server fails closed (`403`/`404`/`422`).

#### `FR-21` OTC-Only Coupon Validation & Mixed-Cart Calculation (`P0`)
- **Actors:** Customer/Patient, Doctor *(storefront mode)*
- **Inputs & Validation:** Coupon code (`3–32` alphanumeric/dash uppercase chars); max **1 coupon per cart** (no stacking).
- **Business Rules:** Server validates active window, global `max_uses`, per-user usage limit, minimum OTC spend (`Rp`), and `scope = 'OTC_ONLY'`. If a cart mixes companion OTC items with E-Prescription *Obat Keras* items, the discount applies **strictly to the OTC subtotal** (`0 Rp` discount on *Obat Keras* lines). Coupons are rejected (`422`) on carts containing only *Obat Keras* items, and blocked entirely on Live Chat and Clinic Appointment endpoints.
- **Acceptance Criteria:**
  - **Given** a cart has `Rp 100.000` OTC items + `Rp 80.000` prescribed *Obat Keras* and a `10%` OTC coupon is applied, **When** totals calculate, **Then** the discount equals `Rp 10.000` (10% of OTC only), never `Rp 18.000`.
  - **Given** a cart contains only an *Obat Keras* E-Prescription item, **When** any coupon is submitted, **Then** the server rejects it with an explanatory message that coupons apply to OTC products only.

#### `FR-22` Shipping & Fulfillment Selector (Indonesia-Wide Regular, Instant/Same-Day & Clinic Self-Pickup) (`P0`)
- **Actors:** Customer/Patient, Doctor *(storefront mode)*
- **Inputs & Validation:** Fulfillment mode (`REGULAR_COURIER`, `INSTANT_SAMEDAY`, `CLINIC_SELF_PICKUP`), selected saved address (for courier modes) or Clinic Fourteens counter pickup slot info (for self-pickup).
- **Business Rules:** Computes realistic demo-safe IDR shipping rates and ETA ranges via the swappable courier DIP adapter using destination zone/distance (`Rp 0` for `CLINIC_SELF_PICKUP`). Instant/Same-Day option is available for eligible Greater Jakarta / clinic-radius addresses; nationwide Regular couriers cover all Indonesian postal codes.
- **Acceptance Criteria:**
  - **Given** a customer selects `CLINIC_SELF_PICKUP`, **When** checkout totals refresh, **Then** shipping fee becomes `Rp 0` and Clinic Fourteens pickup instructions display without requiring a courier tier.

#### `FR-23` Demo-Safe Payment Methods Checkout & Paid-Finality Double Confirmation (`P0`)
- **Actors:** Customer/Patient, Doctor *(storefront mode)*
- **Inputs & Validation:** Payment method enum (`LINKED_EWALLET [OVO|GOPAY|DANA]`, `QRIS`, `BANK_VA [BCA|MANDIRI|BNI|BRI]`, `CARD`), mandatory `Idempotency-Key` (UUIDv4), **mandatory CRUD double-confirmation modal** prior to order & payment creation.
- **Business Rules:**
  - Double-confirmation modal summarizes items (highlighting any signed E-Prescription line), fulfillment method, OTC coupon discount, shipping fee, grand total (`Rp`), selected payment method, and an explicit **Paid Finality Notice**: *"Once payment is completed, orders cannot be cancelled or refunded in Clinic Fourteens."*
  - Server recomputes all totals, locks `e_prescriptions` (if Path A), `coupons`, and candidate unexpired `product_batches` in deterministic FEFO order (`ORDER BY expiry_date ASC, id ASC FOR UPDATE`), creates the `PENDING_PAYMENT` order, and opens the realistic demo-safe payment flow (QRIS scannable code, Bank VA number with copy button, Card entry validation, or one-click linked e-wallet confirmation — **zero `"sandbox"` labels**).
  - Upon payment confirmation (`PAID`), FEFO stock deducts atomically, coupon redemption increments, and any linked Path A `e_prescription` transitions to `CONSUMED_ONLINE` (preventing double use at the clinic counter).
- **Acceptance Criteria:**
  - **Given** a customer confirms the double-confirmation modal and completes QRIS/VA/Card/E-Wallet payment, **When** settlement confirms, **Then** order status becomes `PAID_PROCESSING`, FEFO batches decrement from earliest valid expiry first, and any linked E-Prescription becomes `CONSUMED_ONLINE`.
  - **Given** the same `Idempotency-Key` is retried on network drop, **When** re-submitted, **Then** the server returns the original order without double-deducting stock or duplicating charges.

#### `FR-24` Unpaid-Only Order Cancellation & Automatic Expiry (`P0`)
- **Actors:** Customer/Patient, System Sweep
- **Inputs & Validation:** Action `"Cancel Unpaid Order"` on orders strictly in `PENDING_PAYMENT`, gated by **CRUD double-confirmation modal**.
- **Business Rules:** Allowed **ONLY** while `status = 'PENDING_PAYMENT'`. Unpaid orders expire automatically after 24 hours (`PAYMENT_EXPIRED`, evaluated lazily on read + periodic sweep). If an unpaid Path A E-Prescription order is cancelled or expires while the prescription is still `< 7 days` old, the prescription cleanly returns to `ISSUED_SIGNED`. **Once `PAID`, cancel/refund endpoints and UI controls do not exist (`409 Conflict` on any state-revert attempt).**
- **Acceptance Criteria:**
  - **Given** an order is `PENDING_PAYMENT`, **When** the customer confirms `"Cancel Unpaid Order"`, **Then** status transitions to `CANCELLED_UNPAID` and any linked still-valid E-Prescription reverts to `ISSUED_SIGNED`.
  - **Given** an order is `PAID_PROCESSING` or later, **When** the customer opens Order Detail, **Then** zero cancel or refund button renders and only `"Need Help? Open Support Ticket"` is offered.

#### `FR-25` Late Payment Reconciliation Guard (Fail-Closed Paid Finality) (`P1`)
- **Actors:** Payment Webhook / Adapter, System
- **Inputs & Validation:** Verified `HMAC-SHA256` signed callback with `<= 5 min` timestamp replay window and unique `(provider, event_id)`.
- **Business Rules:** If a verified payment callback arrives after an unpaid hold already flipped to `PAYMENT_EXPIRED` or `CANCELLED_UNPAID`, the server never silently drops the payment and never triggers an automated refund; it records a **`PAYMENT_RECONCILIATION_ALERT`**, notifies `ADMIN_MANAGER` / `DEVELOPER`, and keeps order state consistent.
- **Acceptance Criteria:**
  - **Given** an unpaid order expired and a valid signed payment callback arrives afterward, **When** processed, **Then** a `PAYMENT_RECONCILIATION_ALERT` logs cleanly for Admin Manager review and duplicate webhook replays return `200 OK` no-op.

#### `FR-26` Order Tracking, Status Timeline & Clinic Self-Pickup Confirmation (`P0`)
- **Actors:** Customer/Patient, Doctor *(storefront mode)*
- **Inputs & Validation:** Route `/account/orders` (filtered by status, paginated) and `/account/orders/:opaqueOrderId`.
- **Business Rules:** Displays visual progress stepper:
  - Courier path: `Pending Payment -> Paid & Processing -> Packing -> Shipped -> Delivered -> Completed`
  - Self-pickup path: `Pending Payment -> Paid & Processing -> Packing -> Ready for Pickup -> Collected -> Completed`
  - Displays courier tracking code, masked delivery address, item breakdown, BPOM/batch reference on receipt, and **excludes raw KTP NIK or clinical chat details** from shipping labels/public receipts. Customer can click `"Confirm Order Received"` on `DELIVERED` / `COLLECTED` (double-confirmed) to advance to `COMPLETED` (or auto-completes cleanly after delivery window).
- **Acceptance Criteria:**
  - **Given** a customer owns an order in `DELIVERED`, **When** they click `"Confirm Order Received"` and confirm the modal, **Then** status updates to `COMPLETED` and unlocks product reviews.
  - **Given** Customer B visits Customer A's `/account/orders/:opaqueOrderId`, **When** requested, **Then** the server returns uniform `404 Not Found`.

#### `FR-27` Post-Completion Verified Product Reviews (`P1`)
- **Actors:** Customer/Patient, Doctor *(storefront mode)*
- **Inputs & Validation:** `order_item_id`, star rating (`1–5` int), review text (`10–500` chars, sanitized plain text), optional review photo upload (`<= 3` images, `<= 5 MB` each -> magic-byte validated, EXIF-stripped `.webp`); **CRUD double-confirmation modal** on Submit.
- **Business Rules:** Restricted strictly to `COMPLETED` orders and **1 review per purchased order item** (prevents review spam and unverified ratings). Displays `"Verified Purchase"` badge (plus `"Doctor"` badge if reviewer is a doctor, without implying clinical endorsement). Updates medicine average rating and review count transactionally.
- **Acceptance Criteria:**
  - **Given** a customer's order is `COMPLETED`, **When** they submit a 5-star review with a `.jpg` photo and confirm the modal, **Then** the review publishes with an EXIF-stripped `.webp` image and subsequent review attempts on the same order item are rejected with `409 Conflict`.

#### `FR-28` Patient E-Prescription Wallet View (Path A vs. Path B Choice) (`P0`)
- **Actors:** Customer/Patient
- **Inputs & Validation:** Route `/account/prescriptions` and `/account/prescriptions/:opaquePrescriptionId`.
- **Business Rules:** Lists all doctor-signed E-Prescriptions issued from the Doctor Workspace (outside live chat) showing issuing doctor name, specialty, verified **STR** & **SIP** snapshot, digital signature verification badge (plus optional doctor `.webp` signature stamp), prescribed items + dosage instructions, 7-day countdown timer, and status (`ISSUED_SIGNED`, `PENDING_KYC`, `ACTIVE_PICKUP`, `CONSUMED_ONLINE`, `REDEEMED_OFFLINE`, `EXPIRED_7D`, `VOIDED`). On an active `ISSUED_SIGNED` prescription, presents two mutually exclusive buttons:
  1. **"Order Online (Add to Cart)"** -> triggers Path A (`FR-20`, gated by KTP + Face Confirmation).
  2. **"Pickup at Clinic Fourteens (Offline Slip)"** -> triggers Path B (`PRD-2.md`, gated by KTP + Face Confirmation, generating QR + opaque Ref ID).
- **Acceptance Criteria:**
  - **Given** a patient opens an `ISSUED_SIGNED` E-Prescription, **When** they choose Path B and activate an Offline Pickup Slip, **Then** Path A (`"Order Online"`) disables permanently so the prescription cannot be fulfilled twice.

---

## 6. Module Group A Screen Inventory, Surface Mode & 6 UI States

*(Every screen below MUST enforce all **6 mandatory UI states**: `Populated`, fixed-height `Loading` skeletons preventing CLS, `Empty`, `Validation Error`, `API Error`, and `Permission Guard`. Storefront & public pages have `Admin Top KPI Strip = N/A`; all Store Dashboard KPI strips are inventoried in `docs/PRD-3.md`.)*

| Route | Purpose | Surface Mode | Admin KPI Strip | Mandatory 6 UI States Highlights |
| :--- | :--- | :---: | :---: | :--- |
| `/` | Public landing page, service overview, featured categories, specialists & SEO articles | `Persuade` | N/A | Fixed-height hero/card skeletons; empty fallback for featured rows; graceful API retry banner |
| `/guide`, `/faq` | Complete Clinic Fourteens usage guidance & searchable FAQ | `Persuade` | N/A | Accordion skeletons; `"No matching FAQ"` empty state with reset chip |
| `/articles`, `/articles/:slug` | Published SEO health articles list & editorial reader | `Persuade` | N/A | Fixed-ratio `.webp` cover skeletons; `404` stealth state for unpublished/draft slugs |
| `/doctors`, `/doctors/:opaqueDoctorId` | Specialist directory & doctor profile (availability, fees, STR/SIP links) | `Persuade` | N/A | Status badge skeletons; `"No specialists match filter"` empty state; `404` on invalid ID |
| `/doctors/:opaqueDoctorId/credentials/:type` | Dedicated new-tab non-downloadable `.pdf` STR/SIP viewer (`PDF.js <canvas>`) | `Operate` | N/A | Canvas page skeleton; watermark overlay; expired-token reload prompt; `404` on invalid ID/type |
| `/login`, `/register`, `/verify-email`, `/forgot-password` | Email OTP registration, login (password + optional PIN), password reset | `Operate` | N/A | Inline field validation errors; OTP cooldown timer; lockout notice on 5 wrong PINs; redirect guard if logged in |
| `/pharmacy`, `/pharmacy/:slug` | Online pharmacy catalog (quick filters) & BPOM/CPOB product detail page | `Persuade` / `Operate` | N/A | Card grid skeletons; `"No medicines found"` empty state; disabled Add-to-Cart + specialist consult CTA on *Obat Keras* |
| `/account/profile`, `/account/security` | Profile editor (`.webp` avatar), optional PIN toggle, tracked active login devices | `Operate` | N/A | Zero-flash `RequireAuth` guard; CRUD double-confirmation modals on save/PIN/revoke |
| `/account/addresses`, `/account/wallets` | Primary/secondary map-pinpoint addresses (Leaflet) & linked OVO/GoPay/DANA wallets | `Operate` | N/A | Map tile fallback grid; Indonesia bounds validation; CRUD double-confirm on create/update/delete/unlink |
| `/account/wishlist`, `/cart` | Saved medicines & server-validated cart (OTC + locked E-Prescription lines + OTC coupon) | `Operate` | N/A | Stock-drop warning banner; coupon OTC-only validation message; double-confirm on remove/clear |
| `/checkout` | Shipping/self-pickup selector, payment methods (with logo slots) & Paid Finality modal | `Operate` | N/A | Empty-cart redirect guard; double-confirmation Paid Finality modal; idempotent loading button |
| `/account/orders`, `/account/orders/:opaqueOrderId` | Order history, progress stepper, receipt & post-completion review modal | `Operate` | N/A | Timeline skeleton; `"No orders yet"` CTA; uniform `404` on non-owned ID; zero cancel/refund UI on paid orders |
| `/account/prescriptions`, `/account/prescriptions/:opaquePrescriptionId` | Doctor-signed E-Prescription wallet (Path A Online Cart vs. Path B Offline Pickup Slip) | `Operate` | N/A | 7-day expiry countdown; KYC trigger gate; mutually exclusive Path A/B disabled states; uniform `404` on non-owned ID |

---

## 7. Global Non-Functional Requirements (`NFR-01` to `NFR-04`)

### `NFR-01` Performance & Media Processing (`.webp` Images & `.pdf`-Only STR/SIP)
- **Web Vitals & Latency:** Desktop LCP `< 2.0s`, CLS `< 0.05` (fixed-height skeletons and explicit aspect ratios), p95 read API latency `< 300ms`, p95 write API latency `< 600ms` under Tier 0 free-tier targets.
- **Uploaded Image WebP Compression Pipeline (Mandatory):** Every uploaded image (product photos, SEO covers, user/doctor avatars, live chat symptom photos, review photos, KYC face frames, optional doctor signature stamps) undergoes server-side size/dimension caps (`<= 5 MB`), **magic-byte inspection** (accepting real JPEG/PNG/WebP only; rejecting inline SVG, HTML, scripts, and polyglots), **EXIF/GPS/ICC metadata stripping**, and automatic **`.webp` conversion/compression** before opaque-key storage.
- **Doctor STR & SIP `.pdf`-Only Pipeline:** STR and SIP credential uploads accept **`.pdf` extension and `application/pdf` MIME type only**, verify `%PDF-` magic bytes (`<= 5 MB`), reject dangerous PDF actions where detectable (`/JavaScript`, `/Launch`, `/OpenAction`, `/EmbeddedFile`), store outside public webroot, and serve strictly through the dedicated new-tab **PDF.js `<canvas>`** watermarked view-only page (`Cache-Control: no-store`, zero download/print toolbar).

### `NFR-02` Accessibility (WCAG 2.1 AA)
- **0 critical and 0 serious `axe-core` violations** across desktop (`1440x900`) and mobile (`390x844`) viewports.
- Full keyboard navigation (including accordion admin navigation, KPI `(i)` tooltips, CRUD double-confirmation modals, Leaflet address fallback inputs, and FAQ accordions), visible `:focus-visible` outlines, color-independent *Golongan Obat* indicators (shape/letter `"K"` + text label alongside Green/Blue/Red dots), and full `prefers-reduced-motion: reduce` compliance.

### `NFR-03` Security, Modern Cryptography, 4-Layer Non-Guessable URLs, UU PDP Technical Controls & Continuous CI
- **Modern Cryptography:**
  - **Argon2id** (`m=19456` KiB, `t=2`, `p=1` minimum; `scrypt` fallback only if Argon2id binding unavailable) for account passwords and optional login PINs.
  - **AEAD (`AES-256-GCM` or `ChaCha20-Poly1305`)** with per-record random nonces, AAD, and `key_version` for encrypted 16-digit KTP NIKs, face confirmation payloads, linked e-wallet tokens, and live chat transcripts.
  - **Keyed `HMAC-SHA256`** for email OTP digests, account-bound KTP matching hash (zero plaintext NIK scanning), and pickup slip QR tags; **`Ed25519` (or keyed `HMAC-SHA256`)** for tamper-evident doctor-signed E-Prescription snapshots.
- **4-Layer Non-Guessable URL & Anti-Enumeration Defense-in-Depth:**
  1. **Layer 1:** 128-bit+ opaque IDs (UUIDv4/v7 or 21+ char NanoID/ULID) on all orders, chats, prescriptions, slips, appointments, tickets, PII requests, staff, and private media; zero sequential auto-increment ints in URLs/API responses.
  2. **Layer 2:** Env-configured non-dictionary `ADMIN_ROUTE_PREFIX` (banning `/admin`, `/staff`, `/cms`, `/backoffice`, `/api/admin`), excluded from public links/`robots.txt`/`sitemap.xml` and strictly isolated from compiled public JS bundles.
  3. **Layer 3:** Uniform `404 Not Found` stealth parity on unauthorized hidden-route probes and non-owned opaque IDs + global `Referrer-Policy: no-referrer`.
  4. **Layer 4:** Hard server-side AuthN/RBAC/row-ownership checks + aggressive `401`/`404` burst rate limits.
- **10-Control OWASP Top 10:2025 / API Top 10:2023 / ASVS 5.0 Baseline + Healthcare/Pharmacy Category Controls:**
  1. **BOPLA:** Strict input allowlist DTOs & explicit output serializer DTOs (preventing mass assignment of `role`, `drug_classification`, `price`, `kyc_status`, `article_status`, `doctor_badge`).
  2. **Unrestricted Resource Consumption:** Body size caps, pagination caps, DB statement timeouts, upload caps, and per-IP/per-account rate limits (OTP, PIN lockout, KYC retries, chat, QR lookups, STR/SIP previews, PII unlocks).
  3. **Sensitive Business Flow & Concurrency:** Mandatory `Idempotency-Key` (24h TTL, SHA-256 body hash), server-side IDR & OTC-only coupon recalculation, strict paid finality, and `docs/Database.md` `SELECT FOR UPDATE` locking (5-chat cap, 30-min appt slots, deterministic FEFO batch ordering, single-use E-Prescription consumption, first-time KTP binding).
  4. **SSRF & Outbound URL Filtering:** Block loopback, RFC1918 private networks, `169.254.169.254`, and blind redirects; allowlist only approved HTTPS endpoints (free-tier SMTP/API, PostHog, OpenStreetMap).
  5. **Fail-Closed Exception Handling (A10:2025):** Atomic transaction rollback on any business, audit-log, crypto, upload, or KYC error; generic sanitized error envelopes with zero stack traces, SQL fragments, or stored NIK hints.
  6. **Injection, XSS & Upload Safety:** Parameterized queries, sanitized SEO article HTML, strict CSP, CSV formula-injection neutralization, `.webp` image pipeline, `.pdf`-only STR/SIP check.
  7. **Token, Session, CSRF, CORS & Cache Hygiene:** `HttpOnly`/`Secure`/`SameSite` cookies (`Strict` + 30m idle timeout + step-up auth for `DEVELOPER`), CSRF validation, strict CORS allowlist, `HSTS`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store, private` on all authenticated/clinical/PII/STR-SIP responses.
  8. **Webhook HMAC & Replay Protection:** Constant-time `HMAC-SHA256`, `<= 5 min` replay window, unique `(provider, event_id)` dedup, strict schema validation.
  9. **API Inventory Hygiene:** Zero shadow/debug/refund/`"sandbox"` routes deployed.
  10. **Redacted Tamper-Resistant Logging & Dual Privacy Wall:** Structured JSON log redaction + **7 Admin Manager-only immutable audit logs** + immutable **`developer_access_logs`** (`INSERT`-only DB privileges).
- **UU PDP-Aligned Technical Controls (Law No. 27 of 2022):** Recorded consent ledger (version/timestamp/purpose), adult/guardian notice, self-service profile edit + Privacy/Data Rights ticket category with `3 × 24h` SLA tracker, PostHog Free Tier strict PII scrubbing, 5-year clinical/order/audit retention & 1-year face-verification retention purge jobs, and `3 × 24h` breach-notice operational checklist in `docs/DEPLOY_PLAN.md`.
- **Secrets, Continuous CI & Option-A Pre-Master Security Gate:** Strictly exclude `.worktrees/`, `.env`, `.env*` (including `.env.example`), `docs/THREAT_MODEL_APP.md`, `docs/THREAT_MODEL_DEVOPS.md`, `.agents/rules/`, `CHANGELOG.md`, and local dev test files from GitHub; run working `.github/workflows/ci.yml` from `Wave 0B` across every iteration; emit test reports to `docs/releases/test-reports/vX.Y.Z-TEST-REPORT.md`; run Option-A Sequential Double-Field Pre-Master Security Gate (`final-security-gate`: Field 1 `THREAT_MODEL_APP.md` -> fix FIRST -> Field 2 `THREAT_MODEL_DEVOPS.md` -> fix -> `SECURITY GATE PASSED`) once per release before `master`.

### `NFR-04` Portability, `$0/mo` Resilience, `< 2 Min` Rollback & Observability
- Health endpoints (`/healthz`, `/readyz`), graceful `SIGTERM` drain (`15s`), **immutable build rollback `< 2 minutes`** paired with `docs/Database.md` expand-and-contract backward-compatible migrations, and encrypted off-host DB backups on a `$0/mo` destination.
- **Cold-Start Safety (`$0/mo` Free-Tier Compute):** All time-sensitive rules (24h appointment hold, 24h unpaid order expiry, 24h chat auto-close, 7-day E-Prescription expiry, 15-minute PII Request TTL, 90-day batch expiry flag) use **hybrid lazy-on-read transactional checks + idempotent periodic sweeps** so free-tier idle sleeps never violate business invariants.
- **Analytics & Alerts:** Non-blocking, short-timeout (`<= 1.5s`) **PostHog Free Tier** (1M events/month, $0, PII-scrubbed) plus lightweight zero-cost error alerting.

---

## 8. Assumptions & Open Questions (Genuine External Dependencies Only)

1. **Provider Logo Assets (`FR-07`):** Custom logo image files for Indonesian e-wallets (OVO, GoPay, DANA), QRIS, banks (BCA, Mandiri, BNI, BRI), cards, and couriers will be supplied by the owner later and dropped into the dedicated static asset slots; crisp fallback badges render in the meantime.
2. **Outside-Code Legal & Regulatory Sign-Off (UU PDP, UU ITE & PSEF):** While Clinic Fourteens implements UU PDP-aligned technical controls and cryptographic doctor-signed E-Prescriptions, real-world commercial launch in Indonesia additionally requires legal counsel review of Privacy Policy/Terms, DPIA/DPO governance, processor DPAs (hosting/SMTP/PostHog), Kemenkes/BPOM PSEF pharmacy licensing, and PSrE certification if legally binding electronic signatures under UU ITE are required.
3. **Exact `$0/mo` Hosting, Database & Free-Tier Email Provider Selection:** Specific zero-cost hosting, ACID database, private media storage, and free-tier transactional email provider limits (e.g., daily/monthly quotas) will be evaluated and locked in **Pass 2.5** before `docs/Architecture.md` and `docs/Database.md`.