# `docs/PRD-3.md` — Clinic Fourteens (Module Group C: Store Dashboard Ops & Governance)

* **Volume:** `PRD-3 of 3` (Module Group C: Categorized Accordion Store Dashboard, Adaptive KPI Strips with `(i)` Tooltips, Pharmacy/Clinical Ops, `2B` SEO Editorial Gate, 5 Independent Master Data Screens, Staff Provisioning, `5A` 15-Min PII Requests, PostHog Analytics & Exports, and 7+1 Immutable Audit Logs)
* **Foundation Reference:** Inherits App Category (**Healthcare / Telemedicine & Regulated E-Commerce**), Problem Statement, 6-Part JTBD, Global OKRs, Global Scope/Non-Goals, 6-Role Master Permissions Matrix, and Global NFRs (`NFR-01`..`NFR-04`) from [`docs/PRD-1.md`](./PRD-1.md), and clinical/pharmacy state machines from [`docs/PRD-2.md`](./PRD-2.md).
* **Status:** Locked V1.0 Kickoff Baseline | **Version:** `1.0.0` | **Region & Budget:** Indonesia — IDR (`Rp`), `Asia/Jakarta` (WIB) | **\$0/month Free-Cost Target** | **Zero `"sandbox"` UI Copy**

---

## 1. Core User Journeys — Module Group C (1:1 Playwright POM Mapping)

1. **J10 — Basic Admin Daily Pharmacy & Counter Ops (`AdminLoginPage -> AdminOverviewPage -> AdminOrdersPage -> AdminPickupSlipsPage -> AdminTicketsPage`):** `BASIC_ADMIN` logs in via `[ADMIN_ROUTE_PREFIX]`, sees the first-time login greeting and collapsible accordion sidebar (filtered to authorized groups only), inspects top KPI cards with `(i)` tooltips, advances a paid OTC order (`PAID_PROCESSING -> PACKING -> SHIPPED`), verifies and double-confirms a Path B Offline Pickup Slip at the clinic counter (`ACTIVE_PICKUP -> REDEEMED_OFFLINE`), and replies to a customer support ticket.
2. **J11 — `2B` SEO Health Articles Editorial Gate & Audit (`AdminArticlesPage -> AdminArticlesAuditPage`):** `BASIC_ADMIN` drafts and submits an SEO health article (`DRAFT -> PENDING_REVIEW`) with a `.webp` cover image (blocked from self-publishing). `ADMIN_MANAGER` reviews, approves, and publishes (`PUBLISHED`), then verifies the immutable entry inside the Admin Manager-only **SEO Articles Audit** log.
3. **J12 — Master Data, BPOM/CPOB Product Authoring & 90-Day Batch Expiry Alert (`AdminMasterDataPage -> AdminProductsPage -> AdminBatchesModal`):** `ADMIN_MANAGER` creates a manufacturer in the independent *Manufacturers* screen, creates a new BPOM-validated medicine linked to it, adds a batch/lot (`LOT-YYYYMM-XXXX`, `expiry_date >= manufacture_date + 6 months`), and verifies that a batch within `<= 90 days` of expiry triggers the persistent Overview/Products KPI alert and notification bell.
4. **J13 — Staff Provisioning, `.pdf` STR/SIP Upload & `5A` 15-Min PII Request (`AdminStaffPage -> AdminPiiRequestsPage`):** `ADMIN_MANAGER` provisions a new Specialist Doctor account uploading `.pdf`-only STR & SIP files, then submits a reason-coded **PII Request** (`5A`) for one customer's *Obat Keras* KTP verification record, views the watermarked 15-minute view-only panel (zero export), and confirms it auto-relocks on close/expiry.
5. **J14 — `DEVELOPER` Full-Authority Same-Dashboard Inline Audit (`AdminLiveChatAuditPage -> AdminPiiRequestsPage -> AdminDeveloperLogsPage`):** `DEVELOPER` logs into the **same Store Dashboard** (zero standalone portal page), passes step-up verification, opens a `Live Chat Audit` row, enters an inline reason code to inspect the decrypted chat transcript + `.webp` symptom image read-only, and confirms the immutable entry in `developer_access_logs`.

---

## 2. Functional Requirements — Module Group C (`FR-56`..`FR-82`)

### M8. Store Dashboard Accordion Ops, Counter Slip Redemption, `2B` SEO Articles, Products & 5 Master Data Screens, OTC Coupons (`FR-56`..`FR-70`)

#### `FR-56` Store Dashboard Shell, Env-Configured `[ADMIN_ROUTE_PREFIX]`, 3-Tier Guard & Accordion Nav (`P0`)
* **Actors:** `BASIC_ADMIN`, `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Mounted strictly under env-configured non-dictionary `[ADMIN_ROUTE_PREFIX]` (excluded from public JS bundles, `robots.txt`, and `sitemap.xml`). Unauthenticated or non-staff probes return **uniform `404 Not Found` stealth parity** (`Referrer-Policy: no-referrer`).
* **Business Rules:**
  * **First-Time Login Greeting:** Displays a welcoming onboarding banner/greeting on first login to Dashboard Overview summarizing the staff member's role and key operational queues.
  * **Categorized Collapsible Accordion Sidebar (7 Groups):** Dynamically filtered by role so `BASIC_ADMIN` never sees unauthorized links:
    1. **Overview & Monitoring** *(expanded by default)*: Dashboard Overview · Analytics *(Manager/Dev)* · Reports *(Manager/Dev)*
    2. **Pharmacy & Commerce:** Orders Ops · Pickup Slips Counter · Couriers Ops · Products & Inventory · Coupons *(OTC Only)*
    3. **Clinical & Care Ops:** Appointments & Consultations *(metadata only for Basic/Manager)* · Support Tickets
    4. **Content & SEO:** SEO Health Articles
    5. **Master Data:** Medicine Categories / Diseases · Drug Classifications · Dosage Forms · Manufacturers · Doctor Specializations
    6. **Governance & Security** *(Manager/Dev only)*: Staff Management · PII Requests
    7. **Audit Logs** *(Manager/Dev only)*: Orders Audit · Couriers Audit · Products Audit · Support Tickets Audit · Coupons Audit · SEO Articles Audit · Live Chat Audit *(+ Developer Access Audit for `DEVELOPER`)*
  * Active route's parent accordion auto-expands; collapsed group headers display subtle operational alert dots/counts; keyboard-accessible expand/collapse states persist across navigation.
* **Acceptance Criteria:**
  * **Given** a `BASIC_ADMIN` logs in, **When** the sidebar renders, **Then** Governance & Security and Audit Logs accordions are absent, and direct URL navigation to `[ADMIN_ROUTE_PREFIX]/audit/orders` returns `403/404`.
  * **Given** a Guest or Customer visits `[ADMIN_ROUTE_PREFIX]/overview`, **When** requested, **Then** the server returns uniform `404 Not Found` with zero admin bundle leakage.

#### `FR-57` Adaptive 3–4 Card Top KPI Strip With Simplified `(i)` Tooltips on Every Admin Page (`P0`)
* **Actors:** `BASIC_ADMIN`, `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Rendered at the top of every Store Dashboard page.
* **Business Rules:** Each page displays **3–4 hairline-bordered KPI cards** formatted with `tabular-nums`, concise trend/status badges, optional click-to-filter actions, and a keyboard- & hover-accessible **`(i)` tooltip** containing a simplified plain-language description of what the metric measures and how it is calculated.
* **Acceptance Criteria:**
  * **Given** any staff member opens any Store Dashboard screen, **When** they hover or focus the `(i)` icon on any top KPI card, **Then** a concise plain-language tooltip displays without clipping on desktop or mobile.

#### `FR-58` Categorized Admin Notification Bells (`P0`)
* **Actors:** `BASIC_ADMIN`, `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Bell popover + `[ADMIN_ROUTE_PREFIX]/notifications` with category tabs and mark-read actions.
* **Business Rules:**
  * **`BASIC_ADMIN` categories:** `Orders` · `Couriers` · `Tickets` · `Pharmacy Ops` · `Editorial` · `Inventory Alerts` (including 90-day batch expiry alerts).
  * **`ADMIN_MANAGER` / `DEVELOPER` categories:** All `BASIC_ADMIN` categories + **`Approvals`** (`2B` article review queue, `PAYMENT_RECONCILIATION_ALERT`), **`Staff & SIP`** (doctor SIP `<= 90d` expiry, deactivated-doctor paid-session alerts), and **`PII & Audit`** (KTP mismatch escalations, PII Request session events, UU PDP `3 × 24h` privacy tickets).
* **Acceptance Criteria:**
  * **Given** a batch enters the `<= 90 days` expiry window, **When** `BASIC_ADMIN` or `ADMIN_MANAGER` opens the notification bell, **Then** an unread `Inventory Alerts` item appears deep-linking to Products & Inventory.

#### `FR-59` Orders Operations & Fulfillment Management (`P0`)
* **Actors:** `BASIC_ADMIN`, `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Filter by status, fulfillment mode (`REGULAR_COURIER`, `INSTANT_SAMEDAY`, `CLINIC_SELF_PICKUP`), date range (`WIB`), and search by opaque order ref; status transition actions (`PAID_PROCESSING -> PACKING -> SHIPPED` [with courier & tracking code] or `READY_FOR_PICKUP -> COLLECTED`), gated by **CRUD double-confirmation modal**.
* **Business Rules:** Enforces strict **Paid Finality** (zero refund/cancel buttons on paid orders). Displays E-Prescription verification badge on Path A orders without exposing raw KTP NIK or chat content. Every status mutation writes atomically to **Orders Audit**.
* **Acceptance Criteria:**
  * **Given** `BASIC_ADMIN` marks a `PACKING` self-pickup order as `READY_FOR_PICKUP` and confirms the modal, **When** committed, **Then** the customer receives an `Orders` notification and an immutable row writes to `orders_audit`.

#### `FR-60` Clinic Counter Offline Pickup Slip Lookup & Redemption (Path B) (`P0`)
* **Actors:** `BASIC_ADMIN`, `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Lookup by scanned QR payload or opaque `pickup_ref_id`; optional counter handover note (`<= 200` chars); **mandatory CRUD double-confirmation modal** on **"Mark as Redeemed / Picked Up"**.
* **Business Rules:**
  * Verifies HMAC tag on QR payload, checks `status = 'ACTIVE_PICKUP'` and `expires_at > now()`.
  * Displays prescribed items, quantities, dosage instructions, issuing doctor STR/SIP snapshot, and KYC-verified indicator (**never exposing raw KTP NIK or face photo to `BASIC_ADMIN`**).
  * Acquires `SELECT ... FOR UPDATE` on `e_prescriptions` to transition `ACTIVE_PICKUP -> REDEEMED_OFFLINE` atomically (preventing double redemption across concurrent counter tabs -> `409 Already Redeemed`), finalizes FEFO ledger deduction, and writes an immutable audit entry.
  * `ADMIN_MANAGER` / `DEVELOPER` may also **Void** an unredeemed `ACTIVE_PICKUP` slip with mandatory reason (restoring FEFO stock cleanly).
* **Acceptance Criteria:**
  * **Given** two counter tabs submit redemption for the same `ACTIVE_PICKUP` slip simultaneously, **When** both execute, **Then** one succeeds (`REDEEMED_OFFLINE`) and the second returns `409 Already Redeemed`.

#### `FR-61` Couriers Operations & Shipment Tracking Management (`P0`)
* **Actors:** `BASIC_ADMIN`, `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Manage active courier service configurations (Regular, Instant/Same-Day, zone rates, ETA bands, provider logo slot mapping), update shipment tracking milestones (`In Transit`, `Out for Delivery`, `Delivered`, `Delayed`), **CRUD double-confirmation modal** on updates.
* **Business Rules:** Every configuration or tracking override writes atomically to **Couriers Audit**.
* **Acceptance Criteria:**
  * **Given** `BASIC_ADMIN` updates a shipment to `DELIVERED` and confirms the modal, **When** saved, **Then** the linked order advances to `DELIVERED`, customer receives an alert, and `couriers_audit` logs the actor and timestamp.

#### `FR-62` Appointments & Consultations Operations View (Strict Privacy Wall) (`P0`)
* **Actors:** `BASIC_ADMIN`, `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Filterable tables for Clinic Appointments (30-min slots) and Live Chat Consultations (15-min sessions). Counter staff can mark `CONFIRMED_PAID` appointments as `CHECKED_IN -> COMPLETED` or `NO_SHOW` (double-confirmed).
* **Business Rules:**
  * **`BASIC_ADMIN` & `ADMIN_MANAGER` Privacy Wall:** Displays operational metadata **only** (session opaque ID, doctor, masked patient label, consultation type, fee paid, timestamps, closure state, `"Busy"` load indicator, and `has_e_prescription` flag). **Zero chat message text or `.webp` symptom image URLs are ever returned in API payloads for `BASIC_ADMIN` or `ADMIN_MANAGER`.**
  * **`DEVELOPER` Inline Access:** Sees the same page plus an inline **"Inspect Chat Content (Developer Audit)"** button requiring a reason code (`FR-74`).
* **Acceptance Criteria:**
  * **Given** `ADMIN_MANAGER` loads the Consultations Ops table and inspects network responses, **When** API returns data, **Then** only operational metadata fields exist and zero message text or symptom image paths are present.

#### `FR-63` Support Tickets Operations & UU PDP `3 × 24h` SLA Management (`P0`)
* **Actors:** `BASIC_ADMIN`, `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Filter by status (`OPEN`, `IN_REVIEW`, `AWAITING_CUSTOMER`, `RESOLVED`, `CLOSED`), priority (`LOW`, `NORMAL`, `HIGH`, `URGENT`), and category (highlighting `PRIVACY_DATA_RIGHTS_UUPDP`); staff reply (`1–2000` chars), internal note, status/priority update; **CRUD double-confirmation modal** on status/resolution changes.
* **Business Rules:** Displays a live **`3 × 24 hours` SLA countdown** on `PRIVACY_DATA_RIGHTS_UUPDP` tickets per UU PDP Pasal 40–41. Every status, priority, or resolution change writes atomically to **Support Tickets Audit**.
* **Acceptance Criteria:**
  * **Given** a customer opened a `PRIVACY_DATA_RIGHTS_UUPDP` ticket, **When** `ADMIN_MANAGER` opens Support Tickets Ops, **Then** the ticket highlights the `3 × 24h` SLA timer and updates log to `support_tickets_audit`.

#### `FR-64` SEO Health Articles Editorial Workflow (`2B`) & XSS Sanitization (`P0`)
* **Actors:** `BASIC_ADMIN` (draft/edit), `ADMIN_MANAGER` & `DEVELOPER` (approve/publish/unpublish/archive)
* **Inputs & Validation:** Title (`10–140` chars), unique URL slug, category, meta title/description, sanitized rich-text/Markdown body, cover image upload (`<= 5 MB` -> magic-byte checked, EXIF-stripped `.webp`), reviewer note (`<= 300` chars); **CRUD double-confirmation modal** on Submit for Review, Publish, Unpublish, and Archive.
* **Business Rules:**
  * `BASIC_ADMIN` can create/edit `DRAFT` articles and submit to `PENDING_REVIEW`; BOPLA input DTO strictly rejects `BASIC_ADMIN` attempts to set `status = 'PUBLISHED'`, `UNPUBLISHED`, or `ARCHIVED` (`403`).
  * `ADMIN_MANAGER` / `DEVELOPER` can `Approve & Publish` (`PUBLISHED`), `Request Revisions` (`DRAFT` + reviewer note), `Unpublish`, or `Archive`.
  * Server-side HTML sanitizer strips `<script>`, inline `on*` handlers, `javascript:` URLs, and raw `<iframe>` before persistence.
  * Every transition writes atomically to **SEO Health Articles Audit** (viewable strictly by `ADMIN_MANAGER` & `DEVELOPER`).
* **Acceptance Criteria:**
  * **Given** `BASIC_ADMIN` submits a `PATCH` attempting to set `status: "PUBLISHED"`, **When** processed, **Then** the server rejects with `403 Forbidden`.
  * **Given** `ADMIN_MANAGER` approves a `PENDING_REVIEW` article and confirms the modal, **When** saved, **Then** it publishes on `/articles/:slug`, enters `sitemap.xml`, and logs in `seo_articles_audit`.

#### `FR-65` Products & Inventory Management (BPOM NIE, CPOB & Clinical Validation) (`P0`)
* **Actors:** `BASIC_ADMIN` (view & stock/ops edits), `ADMIN_MANAGER` & `DEVELOPER` (full CRUD)
* **Inputs & Validation:** Product name, slug, price (`Rp` integer `> 0`), linked Master Data IDs (Category/Disease, *Golongan Obat*, Dosage Form, Manufacturer, recommended Doctor Specialization(s) for *Obat Keras*), **15-character BPOM NIE** (`^[DG][BTK][LI]\d{2}\d{3}\d{3}\d{2}[A-Z][1-9]$`) + issue/validity dates, **CPOB** certificate reference, all 7 mandatory clinical fields (active ingredients with strength, indications, target symptoms, dosage & administration, contraindications, side effects, storage conditions), product photos (`<= 5` images -> `.webp` pipeline); **CRUD double-confirmation modal** on Create, Update, Archive/Delete.
* **Business Rules:** Cannot transition a product to `PUBLISHED` unless BPOM NIE, CPOB reference, manufacturer link, and all 7 clinical fields pass validation. Every mutation writes atomically to **Products Audit**.
* **Acceptance Criteria:**
  * **Given** `ADMIN_MANAGER` submits a malformed 12-character BPOM NIE, **When** validated, **Then** the server rejects with `422` citing the required 15-character BPOM NIE pattern.

#### `FR-66` Batch / Lot Management, `>= 6 Months` Shelf-Life & 90-Day Expiry Alerts (`P0`)
* **Actors:** `BASIC_ADMIN` (view/ops), `ADMIN_MANAGER` & `DEVELOPER` (full CRUD)
* **Inputs & Validation:** `batch_lot_code` (`^LOT-\d{6}-\d{4}$`), `manufacture_date`, `expiry_date`, `quantity` (`>= 0`); **CRUD double-confirmation modal** on batch creation/adjustment.
* **Business Rules:**
  * Server & DB `CHECK` enforce **`expiry_date >= manufacture_date + 6 months`** (rejects shorter shelf-life with `422`).
  * Any active batch with `expiry_date <= today_wib + 90 days` automatically flags **`EXPIRING_SOON`**, increments the persistent **Expiring `<=90d` KPI card**, and emits an `Inventory Alerts` notification.
  * Expired batches (`expiry_date <= today_wib`) automatically flip to `EXPIRED` and are excluded from FEFO online/pickup stock allocation.
* **Acceptance Criteria:**
  * **Given** `ADMIN_MANAGER` enters `manufacture_date = 2026-01-01` and `expiry_date = 2026-05-01` (4 months), **When** submitted, **Then** validation fails with `422` requiring at least 6 months shelf-life.

#### `FR-67` Five Independent Master Data Screens (`P0`)
* **Actors:** `BASIC_ADMIN` (read-only lookup), `ADMIN_MANAGER` & `DEVELOPER` (full CRUD)
* **Inputs & Validation:** 5 dedicated screens under the **Master Data** accordion:
  1. **Medicine Categories / Diseases** (name, slug, icon/description, active flag)
  2. **Drug Classifications (*Golongan Obat*)** (*Obat Bebas*, *Obat Bebas Terbatas*, *Obat Keras* — system-locked core codes)
  3. **Dosage Forms** (code `10` tablet, `01` capsule, `37` syrup, `29` topical, etc.)
  4. **Manufacturers** (company name, city, country, e.g., `PT Kalbe Farma Tbk — Bekasi, Indonesia`, default CPOB notes)
  5. **Doctor Specializations** (5 V1 specialties + extensible for future)
  * **CRUD double-confirmation modal** on Create, Update, and Deactivate/Delete.
* **Business Rules:** Deleting a master-data record that is currently referenced by active products or doctors is blocked (`409 In Use`) — staff must deactivate or reassign references first. Mutations log to **Products Audit** (or Staff Audit for specializations).
* **Acceptance Criteria:**
  * **Given** a Manufacturer is linked to 3 published medicines, **When** `ADMIN_MANAGER` attempts to delete it, **Then** the server blocks deletion with `409` showing the linked product count.

#### `FR-68` OTC-Only Coupons Management (`P0`)
* **Actors:** `BASIC_ADMIN` (view & active toggle ops), `ADMIN_MANAGER` & `DEVELOPER` (create/edit/archive)
* **Inputs & Validation:** Unique uppercase code (`3–32` chars), discount type (`PERCENT` `1–90%` or `FIXED_IDR`), optional max discount cap (`Rp`), minimum OTC spend (`Rp`), global `max_uses`, per-user limit, validity window (`WIB`), and locked `scope = 'OTC_ONLY'`; **CRUD double-confirmation modal** on Create, Update, and Toggle/Archive.
* **Business Rules:** Server enforces `scope = 'OTC_ONLY'` (never applicable to *Obat Keras* lines, Live Chats, or Clinic Appointments). Every change writes atomically to **Coupons Audit**.
* **Acceptance Criteria:**
  * **Given** `ADMIN_MANAGER` creates an OTC coupon and confirms the modal, **When** saved, **Then** `scope` locks to `OTC_ONLY` and an immutable entry records in `coupons_audit`.

#### `FR-69` Payment Reconciliation Alert Queue (Late Callbacks Under Paid Finality) (`P1`)
* **Actors:** `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Queue view of `PAYMENT_RECONCILIATION_ALERT` items generated when a verified signed payment callback arrives after an unpaid hold already expired (`PRD-1.md` `FR-25`); resolution note (`10–500` chars) + `"Mark Reconciled"` (double-confirmed).
* **Business Rules:** Ensures no verified payment is silently lost while preserving zero automated in-app refunds; logs resolution immutably in **Orders Audit**.
* **Acceptance Criteria:**
  * **Given** a `PAYMENT_RECONCILIATION_ALERT` is open, **When** `ADMIN_MANAGER` enters resolution notes and confirms `"Mark Reconciled"`, **Then** status closes and logs to `orders_audit`.

#### `FR-70` Dashboard Overview Aggregates & Quick-Action Alerts (`P0`)
* **Actors:** `BASIC_ADMIN`, `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Route `[ADMIN_ROUTE_PREFIX]/overview`.
* **Business Rules:** Renders first-time login greeting, 4 adaptive top KPI cards with `(i)` tooltips, quick-action alert cards (expiring batches `<= 90d`, pending pickup slips, open UU PDP `3 × 24h` tickets, pending `2B` SEO article reviews for Manager, SIP `<= 90d` warnings for Manager), and recent operational activity (zero raw PII or chat text).
* **Acceptance Criteria:**
  * **Given** `ADMIN_MANAGER` opens Overview, **When** loaded, **Then** KPI cards, `(i)` tooltips, and actionable operational queues render within p95 `< 300ms`.

---

### M9. Governance: Staff Provisioning, `5A` PII Requests, PostHog Analytics & Exports, 7+1 Immutable Audit Logs & `DEVELOPER` Full-Authority Inline Audit (`FR-71`..`FR-82`)

#### `FR-71` Staff Account Provisioning & Lifecycle Management (`P0`)
* **Actors:** `ADMIN_MANAGER` (Doctors & `BASIC_ADMIN`), `DEVELOPER` (Doctors, `BASIC_ADMIN` & `ADMIN_MANAGER`)
* **Inputs & Validation:** Full name, email (unique), phone, role (`DOCTOR`, `BASIC_ADMIN`, or `ADMIN_MANAGER` for `DEVELOPER` only), status (`ACTIVE | SUSPENDED`); **CRUD double-confirmation modal** on Create, Update, and Suspend/Reactivate.
* **Business Rules:** Provisioned accounts cannot self-register; system sends an email verification code onboarding invite so staff set their own Argon2id password. Suspending a doctor triggers paid-session protection (`PRD-2.md` `FR-55`). `ADMIN_MANAGER` cannot create, edit, or suspend `ADMIN_MANAGER` or `DEVELOPER` accounts (`403`).
* **Acceptance Criteria:**
  * **Given** `ADMIN_MANAGER` provisions a `BASIC_ADMIN` and confirms the modal, **When** saved, **Then** an onboarding email OTP queues in `email_outbox` and the account can set its password.
  * **Given** `ADMIN_MANAGER` attempts to create or suspend a `DEVELOPER` account via API, **When** submitted, **Then** the server rejects with `403 Forbidden`.

#### `FR-72` Doctor Credential Management (`.pdf`-Only STR & SIP Upload + 90-Day SIP Alerts) (`P0`)
* **Actors:** `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Doctor specialty (from Master Data), general chat fee (`Rp`), discounted *Obat Keras* chat fee (`Rp`), clinic appointment fee (`Rp`), 16-digit **STR** number (labeled *Valid Seumur Hidup*), Clinic Fourteens **SIP** number + 5-year `sip_expiry_date`, **`.pdf`-only** STR file upload (`<= 5 MB`), **`.pdf`-only** SIP file upload (`<= 5 MB`), optional handwritten signature `.webp` upload; **CRUD double-confirmation modal** on Save.
* **Business Rules:** Server validates `.pdf` extension, `application/pdf` MIME, `%PDF-` magic bytes, rejects active/risky PDF constructs (`/JavaScript`, `/Launch`, `/OpenAction`, `/EmbeddedFile`), and stores files outside public webroot for the new-tab `PDF.js <canvas>` preview (`PRD-1.md` `FR-06`). Doctors whose `sip_expiry_date <= today_wib + 90 days` trigger persistent `Staff & SIP` alerts.
* **Acceptance Criteria:**
  * **Given** `ADMIN_MANAGER` uploads a `.png` renamed to `.pdf` for a doctor's SIP, **When** inspected server-side, **Then** `%PDF-` magic-byte check fails closed with `422` and stores zero files.

#### `FR-73` Reason-Coded 15-Minute Single-Record PII Request Workflow (`5A`) (`P0`)
* **Actors:** `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Target customer verification opaque ID, mandatory `reason_code` (`IDENTITY_MISMATCH_REVIEW | DISPUTED_VERIFICATION | COUNTER_PICKUP_ESCALATION | COMPLIANCE_AUDIT`), mandatory justification note (`15–300` chars); **mandatory CRUD double-confirmation modal** warning that access is immutably logged and scoped to **1 record**.
* **Business Rules:**
  * Logs `(actor_id, target_user_id, verification_id, reason_code, note, started_at, expires_at = now() + 15 min, ip_hash)` atomically before decrypting the single target customer's AEAD KTP NIK + face confirmation record.
  * Renders inside a **time-limited (15-minute), view-only unmasking panel** with a dynamic viewer-email + timestamp watermark, `Cache-Control: no-store`, and **zero CSV/PDF/image download or export endpoints**.
  * Closing the panel or hitting `expires_at` immediately clears DOM state and relocks the record (`403` on expired session token). `BASIC_ADMIN` is denied (`403`).
* **Acceptance Criteria:**
  * **Given** `ADMIN_MANAGER` submits a valid reason-coded PII Request and confirms the modal, **When** opened, **Then** the single customer's verification record unmasks with a 15-minute countdown and viewer watermark, zero download buttons exist, and after 15 minutes the API returns `403` / masked state.

#### `FR-74` `DEVELOPER` Full-Authority Same-Dashboard Inline Inspection & Step-Up Auth (`P0`)
* **Actors:** `DEVELOPER`
* **Inputs & Validation:** Lives **inside the existing Store Dashboard pages** (`Live Chat Audit`, `Consultations Ops`, `PII Requests` — zero standalone Developer portal page). Requires **step-up verification** (current PIN or email OTP) + lightweight inline **Reason Code** (`SAFETY_INVESTIGATION | MISCONDUCT_REVIEW | SYSTEM_DEBUG | COMPLIANCE_AUDIT`) + short note (`10–200` chars) before decrypting.
* **Business Rules:**
  * `DEVELOPER` sessions use `SameSite=Strict` cookies and a **30-minute idle timeout**.
  * Submitting the inline reason writes an immutable row to **`developer_access_logs`** inside the same transaction before returning decrypted Live Chat message text, private `.webp` symptom image streams, or raw KTP/face verification data (read-only; zero export).
  * If `developer_access_logs` insert fails, decryption fails closed (`500` generic error).
* **Acceptance Criteria:**
  * **Given** `DEVELOPER` opens a `Live Chat Audit` row, completes step-up auth, and submits an inline reason code, **When** unlocked, **Then** decrypted chat messages and `.webp` symptom images display read-only inside the same page and `developer_access_logs` records the immutable access event.

#### `FR-75` PostHog Free Tier Product Analytics Integration & Strict PII Scrubbing (`P0`)
* **Actors:** `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Route `[ADMIN_ROUTE_PREFIX]/analytics` with date range selector (`7d`, `30d`, `90d`, custom).
* **Business Rules:**
  * Integrates **PostHog Free Tier** (1M events/month, `$0`, no credit card) via non-blocking short-timeout (`<= 1.5s`) event dispatch alongside native DB KPI rollups for the **3 V1 OKR funnels** (`OTC Checkout`, `Live Chat -> E-Prescription -> Fulfillment`, `Appointment Confirm-to-Pay`).
  * **Strict PII Scrubbing:** Client & server analytics middleware strips KTP NIK, email, phone, full address/coordinates, symptom text, chat content, and wallet labels — transmitting strictly pseudonymous opaque IDs and funnel enums.
* **Acceptance Criteria:**
  * **Given** a patient completes an *Obat Keras* KYC check and checkout, **When** PostHog events fire, **Then** payload contains only pseudonymous funnel enums and zero KTP NIK, email, phone, or address fields.

#### `FR-76` Operational & Financial Reports Generation (Sanitized CSV & Printable HTML/PDF) (`P0`)
* **Actors:** `ADMIN_MANAGER`, `DEVELOPER`
* **Inputs & Validation:** Route `[ADMIN_ROUTE_PREFIX]/reports`; report type (`SALES_REVENUE_IDR`, `ORDER_FULFILLMENT`, `APPOINTMENT_UTILIZATION`, `CONSULTATION_LOAD_METADATA`, `INVENTORY_VALUATION_90D_EXPIRY`, `PICKUP_SLIP_REDEMPTIONS`, `COUPON_PERFORMANCE`), date range (`WIB`), format (`CSV` | `PRINTABLE_HTML_PDF`).
* **Business Rules:**
  * **$0 Native Generation:** CSV streamed server-side with **formula-injection sanitization** (prefix cells starting with `=`, `+`, `-`, `@`, `\t`, `\r` with `'`); PDF generated via clean browser print-stylesheet HTML (zero paid PDF SaaS).
  * **Privacy Exclusion:** Reports strictly exclude raw KTP NIKs, face artifacts, chat message text, and symptom image URLs.
* **Acceptance Criteria:**
  * **Given** `ADMIN_MANAGER` exports `SALES_REVENUE_IDR` as CSV and a customer name starts with `=CMD()`, **When** downloaded, **Then** the cell is prefixed with `'=CMD()` and zero PII/chat fields appear in the file.

#### `FR-77` Immutable Orders Audit Log (`P0`)
* **Actors:** `ADMIN_MANAGER`, `DEVELOPER` (`BASIC_ADMIN` denied `403`)
* **Inputs & Validation:** Route `[ADMIN_ROUTE_PREFIX]/audit/orders`; filter by date range, actor, opaque order ID, action type; paginated (`max 50/page`).
* **Business Rules:** Read-only view backed by `INSERT`-only DB table (`orders_audit`) capturing order creation, payment settlement, packing/shipping/pickup transitions, Path A E-Prescription consumption, and late-payment reconciliation resolutions (before/after JSON snapshots).
* **Acceptance Criteria:**
  * **Given** any order status changes, **When** `ADMIN_MANAGER` opens Orders Audit, **Then** the immutable entry displays actor, role, timestamp (`WIB`), and before/after state with zero edit/delete actions.

#### `FR-78` Immutable Couriers & Products Audit Logs (`P0`)
* **Actors:** `ADMIN_MANAGER`, `DEVELOPER` (`BASIC_ADMIN` denied `403`)
* **Inputs & Validation:** Routes `[ADMIN_ROUTE_PREFIX]/audit/couriers` and `[ADMIN_ROUTE_PREFIX]/audit/products` with date/actor/entity filters.
* **Business Rules:** Read-only `INSERT`-only views capturing all courier rate/tracking overrides (`couriers_audit`) and all product, BPOM/CPOB, batch/lot, 90-day alert, and Master Data mutations (`products_audit`).
* **Acceptance Criteria:**
  * **Given** `ADMIN_MANAGER` updates a product's BPOM NIE or adds a batch, **When** Products Audit is viewed, **Then** the exact before/after diff appears immutably.

#### `FR-79` Immutable Support Tickets & Coupons Audit Logs (`P0`)
* **Actors:** `ADMIN_MANAGER`, `DEVELOPER` (`BASIC_ADMIN` denied `403`)
* **Inputs & Validation:** Routes `[ADMIN_ROUTE_PREFIX]/audit/tickets` and `[ADMIN_ROUTE_PREFIX]/audit/coupons`.
* **Business Rules:** Read-only `INSERT`-only views capturing ticket status/priority/assignment/UU PDP SLA resolutions (`support_tickets_audit`) and OTC coupon creation, edits, toggles, and redemptions (`coupons_audit`).
* **Acceptance Criteria:**
  * **Given** a `BASIC_ADMIN` updates a support ticket priority to `URGENT`, **When** `ADMIN_MANAGER` opens Support Tickets Audit, **Then** the actor and change appear immutably while `BASIC_ADMIN` remains blocked (`403`) from viewing the audit log.

#### `FR-80` Immutable SEO Health Articles Audit Log (`2B`) (`P0`)
* **Actors:** `ADMIN_MANAGER`, `DEVELOPER` (`BASIC_ADMIN` denied `403`)
* **Inputs & Validation:** Route `[ADMIN_ROUTE_PREFIX]/audit/articles`.
* **Business Rules:** Read-only `INSERT`-only view capturing every `DRAFT`, edit, `PENDING_REVIEW`, `PUBLISHED`, `Request Revisions`, `UNPUBLISHED`, and `ARCHIVED` transition (`seo_articles_audit`).
* **Acceptance Criteria:**
  * **Given** `BASIC_ADMIN` drafts an article and `ADMIN_MANAGER` publishes it, **When** `ADMIN_MANAGER` opens SEO Articles Audit, **Then** both actor transitions appear chronologically and `BASIC_ADMIN` gets `403` on the route.

#### `FR-81` Immutable Live Chat Metadata Audit Log (`P0`)
* **Actors:** `ADMIN_MANAGER`, `DEVELOPER` (`BASIC_ADMIN` denied `403`)
* **Inputs & Validation:** Route `[ADMIN_ROUTE_PREFIX]/audit/live-chats`; filter by date, doctor, consultation type, closure reason (`CLOSED_DUAL`, `CLOSED_AUTO_24H`, `CANCELLED_UNPAID`, `EXPIRED_UNPAID`).
* **Business Rules:** Read-only `INSERT`-only view (`live_chat_audit`) displaying strictly lifecycle/status metadata: opaque session ID, consultation type, fee paid, payment timestamp, **who initiated/started**, doctor's first-reply timestamp, `WRAP_UP` timestamp, **who requested/confirmed close first** (doctor vs. patient), dual-close vs. **`24h` auto-close safety valve**, and `has_e_prescription` flag. Zero message text or `.webp` symptom URLs exposed to `ADMIN_MANAGER`; `DEVELOPER` unlocks inline read-only content inspection via `FR-74`.
* **Acceptance Criteria:**
  * **Given** a chat auto-closes 24 hours after the doctor marked finished, **When** `ADMIN_MANAGER` opens Live Chat Audit, **Then** the row shows `doctor_closed_first = true`, `closure_reason = CLOSED_AUTO_24H`, and zero message content.

#### `FR-82` Immutable `developer_access_logs` & UU PDP `3 × 24h` Breach Incident Log (`P0`)
* **Actors:** `DEVELOPER` (full view of `developer_access_logs` + breach log), `ADMIN_MANAGER` (breach incident log & readiness)
* **Inputs & Validation:** Route `[ADMIN_ROUTE_PREFIX]/audit/developer-access` (`DEVELOPER` only) and UU PDP Incident Readiness panel (mandatory 3 UU PDP Pasal 46 notice fields: *exposed data scope, incident time/cause, remediation steps*).
* **Business Rules:** `developer_access_logs` is `INSERT`-only at the DB privilege layer (even `DEVELOPER` cannot edit or delete entries). Breach incident records track a **`3 × 24 hours` notification SLA timer** for affected users and Indonesia's PDP supervisory authority (aligned with `docs/DEPLOY_PLAN.md`).
* **Acceptance Criteria:**
  * **Given** `DEVELOPER` inspects a decrypted chat transcript, **When** `developer_access_logs` is queried, **Then** the actor, target session ID, reason code, and WIB timestamp persist immutably with zero update/delete endpoints.

---

## 3. Module Group C Screen Inventory, Surface Mode, Adaptive KPI Strips & 6 UI States

*(Every Store Dashboard screen below runs in **`Operate`** mode, lives inside the collapsible categorized accordion shell under `[ADMIN_ROUTE_PREFIX]`, renders a **3–4 card hairline-bordered Top KPI Strip with `(i)` tooltips** using `tabular-nums`, and enforces all **6 mandatory UI states**: `Populated`, fixed-height `Loading` skeletons, `Empty`, `Validation Error`, `API Error`, and `Permission Guard`.)*

| Route (`[ADMIN_ROUTE_PREFIX]/...`) | Accordion Category | Role Access | 3–4 Top KPI Cards *(Each With Simplified `(i)` Tooltip)* |
| :--- | :--- | :---: | :--- |
| `/overview` | Overview & Monitoring | Basic · Manager · Dev | `Today's Revenue (Rp)` · `Pending Orders & Pickups` · `Active Chats / Appointments` · `Expiring Batches (<=90d)` |
| `/analytics` | Overview & Monitoring | Manager · Dev | `OTC Conversion Rate` · `Chat-to-Rx Fulfillment` · `Appt Confirm-to-Pay` · `Net Revenue (30d)` |
| `/reports` | Overview & Monitoring | Manager · Dev | `Reports Generated (30d)` · `Total Gross Revenue (30d)` · `Expiring Stock Value (<=90d)` · `Active Coupons Used` |
| `/orders` | Pharmacy & Commerce | Basic · Manager · Dev | `Awaiting Packing` · `Ready for Clinic Pickup` · `In Delivery` · `Unpaid Expired / Cancelled (7d)` |
| `/pickup-slips` | Pharmacy & Commerce | Basic · Manager · Dev | `Active Unredeemed Slips` · `Redeemed Today` · `Expiring <=48h` · `Voided / Expired (7d)` |
| `/couriers` | Pharmacy & Commerce | Basic · Manager · Dev | `Active Couriers` · `Instant/Same-Day In Transit` · `Regular In Transit` · `Delayed Shipments` |
| `/products` | Pharmacy & Commerce | Basic (ops) · Manager · Dev | `Published SKUs` · `Low Stock Batches` · `Expiring <=90 Days` · `Obat Keras SKUs` |
| `/coupons` | Pharmacy & Commerce | Basic (ops) · Manager · Dev | `Active OTC Promos` · `Total Redemptions (30d)` · `Quota Near Cap` · `Expiring <=7 Days` |
| `/clinical-ops` | Clinical & Care Ops | Basic · Manager · Dev | `Pending Doctor Confirm` · `Awaiting Payment (24h)` · `Live Chats Active` · `Doctors Busy (5/5)` |
| `/tickets` | Clinical & Care Ops | Basic · Manager · Dev | `Open Tickets` · `UU PDP Rights (<=72h SLA)` · `Urgent / High Priority` · `Resolved (7d)` |
| `/articles` | Content & SEO | Basic (draft) · Manager · Dev | `Published Articles` · `Pending Review` · `Open Drafts` · `Archived` |
| `/master-data/:type` *(5 screens)* | Master Data | Basic (read) · Manager · Dev | `Total Records` · `Active Records` · `Linked Products / Doctors` · `Unassigned / Unused` |
| `/staff` | Governance & Security | Manager · Dev | `Active Doctors` · `Doctors Online / Lembur` · `Active Basic Admins` · `SIP Expiring <=90d` |
| `/pii-requests` | Governance & Security | Manager · Dev | `PII Requests (30d)` · `Active Unmasked Sessions` · `Blocked KTP Mismatches` · `Last Access` |
| `/audit/:domain` *(7+1 logs)* | Audit Logs | Manager (7) · Dev (7+1) | `Events Today` · `Critical / Override Events` · `Unique Actors (7d)` · `Last Recorded Action` |