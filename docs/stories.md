# `docs/stories.md` — Clinic Fourteens User Stories & Acceptance Criteria

* **App Category:** Healthcare / Telemedicine & Regulated E-Commerce (Online Pharmacy + Clinical Appointment Booking)
* **Status:** Locked V1.0 Stories Baseline | **Version:** `1.0.0`
* **Traceability Coverage:** `100%` (`FR-01`..`FR-82` across [`docs/PRD-1.md`](./PRD-1.md), [`docs/PRD-2.md`](./PRD-2.md), [`docs/PRD-3.md`](./PRD-3.md))
* **Linked Specs:** [`docs/DESIGN.md`](./DESIGN.md), [`docs/Architecture.md`](./Architecture.md), [`docs/Database.md`](./Database.md), `docs/PLAN-1..3.md`

---

## Epic 1 — Public Discovery, SEO Articles, Doctor Directory & STR/SIP Preview (`M1`: `FR-01`..`FR-07`)

### `US-01` Public Landing Page, Usage Guide & Searchable FAQ (`FR-01`, `FR-02`, `FR-07`)
**As a** Guest or Patient, **I want to** explore Clinic Fourteens' services, featured categories, specialists, usage guidance, and FAQ, **so that** I understand how the pharmacy, live chat, appointments, and paid-finality rules work before signing up.
- **Given** a visitor opens `/`, **When** the page loads, **Then** the sticky centered rounded-pill navbar, hero overview, featured categories, top OTC products, specialist highlights, published SEO articles, Back-to-Top button (after `400px` scroll), and big-logo multi-column footer render with zero `"sandbox"` copy and zero `[ADMIN_ROUTE_PREFIX]` links.
- **Given** a visitor opens `/faq` and filters by `"Obat Keras & E-Prescription"`, **When** results update, **Then** matching accordion items expand cleanly via keyboard and pointer.
- **Given** provider logo assets are absent or later dropped into static slots, **When** payment/courier UI renders, **Then** crisp fallback badges or dropped-in logos render with zero layout shift.

### `US-02` Published SEO Health Articles Reader (`FR-03`)
**As a** Guest or Patient, **I want to** read verified health articles on `/articles/:slug`, **so that** I can learn about wellness topics with safe, fast-loading SEO pages.
- **Given** an article has `status = 'PUBLISHED'`, **When** a visitor opens `/articles/:slug`, **Then** sanitized HTML content, `.webp` cover image, canonical URL, Open Graph tags, and JSON-LD `Article` metadata render with zero raw `<script>` execution.
- **Given** an article is `DRAFT`, `PENDING_REVIEW`, `UNPUBLISHED`, or `ARCHIVED`, **When** requested publicly, **Then** the server returns uniform `404 Not Found`.

### `US-03` Specialist Doctor Directory & Live Availability (`FR-04`, `FR-05`)
**As a** Guest or Patient, **I want to** browse specialist doctors across the 5 V1 specialties and inspect their live availability, fees, and STR/SIP metadata, **so that** I can choose a licensed doctor for live chat or an appointment.
- **Given** a doctor currently holds `5/5` active live chats, **When** a visitor views `/doctors`, **Then** the doctor card shows `"Busy"`, disables starting a new live chat, and keeps `"Notify When Online"` and clinic appointment viewing accessible.
- **Given** a visitor opens `/doctors/:opaqueDoctorId`, **When** rendered, **Then** the 16-digit STR (*Valid Seumur Hidup*), 5-year Clinic Fourteens SIP metadata, normal vs. *Obat Keras* chat fees, appointment fee, and `"Preview STR"` / `"Preview SIP"` links appear.

### `US-04` Dedicated New-Tab Non-Downloadable `.pdf` STR/SIP Preview (`FR-06`)
**As a** Patient, **I want to** preview a doctor's official STR and SIP `.pdf` documents in a dedicated new tab, **so that** I can verify their credentials without downloading or exporting raw files.
- **Given** a user clicks `"Preview STR"` or `"Preview SIP"`, **When** `/doctors/:opaqueDoctorId/credentials/:type` opens in a new tab, **Then** `PDF.js <canvas>` renders the pages with a repeating diagonal verification watermark, zero download/print/export toolbar buttons, `Cache-Control: no-store`, and `Referrer-Policy: no-referrer`.
- **Given** someone requests the private storage key directly without a valid short-lived viewer token, **When** processed, **Then** the server returns `404 Not Found`.

---

## Epic 2 — Identity, Auth Security, Profile, Map Addresses & E-Wallets (`M2`: `FR-08`..`FR-14`)

### `US-05` Email OTP Registration, Login & Password Reset (`FR-08`, `FR-09`)
**As a** Customer or Provisioned Staff Member, **I want to** register and reset my password using a 6-digit email verification code with UU PDP consent, **so that** my account is securely verified.
- **Given** a guest submits valid registration fields and accepts UU PDP consent, **When** they verify the 6-digit email OTP within 10 minutes, **Then** their password hashes with Argon2id, consent logs immutably, and an `HttpOnly`/`Secure` session starts.
- **Given** a user enters 5 invalid OTPs, **When** the 5th attempt fails, **Then** the OTP invalidates and requires a rate-limited fresh code (60s cooldown).
- **Given** a user completes email OTP password reset and confirms the double-confirmation modal, **When** saved, **Then** all other active device sessions revoke immediately.

### `US-06` Optional 6-Digit Login PIN & Tracked Active Devices (`FR-10`, `FR-11`)
**As a** Customer or Doctor, **I want to** toggle an optional 6-digit login PIN and manage my active login devices, **so that** I can sign in quickly while revoking unfamiliar sessions.
- **Given** a user verifies their password, sets a 6-digit PIN, and confirms the double-confirmation modal, **When** they fail PIN entry 5 times consecutively, **Then** PIN login locks for 30 minutes and requires full email + password authentication.
- **Given** a user revokes a second active device via double confirmation, **When** that device sends its next API request, **Then** the server immediately returns `401 Unauthorized`.

### `US-07` Profile Editing, `.webp` Avatar & `"Doctor"` Storefront Badge (`FR-12`)
**As a** Customer or Doctor, **I want to** update my profile and upload an avatar, **so that** my account stays accurate and my `"Doctor"` badge displays when shopping personally.
- **Given** a user uploads a `.png` avatar and confirms the modal, **When** saved, **Then** it stores as an EXIF-stripped `.webp`; uploading a renamed `.svg` fails closed with `422`.
- **Given** an authenticated Doctor browses the storefront, **When** the navbar renders, **Then** the `"Doctor"` badge and `"Doctor Workspace"` switch link appear, and any BOPLA tampering with `role` in `PATCH /api/account/profile` is rejected.

### `US-08` Primary & Secondary Addresses With Leaflet Map Pinpoint & E-Wallet Linking (`FR-13`, `FR-14`)
**As a** Customer, **I want to** save primary/secondary addresses with a map pinpoint and courier notes, and link my OVO, GoPay, or DANA e-wallet, **so that** checkout is fast and accurate.
- **Given** a customer pins a location within Indonesia bounds on OpenStreetMap/Leaflet, adds courier notes, and confirms Create, **When** saved, **Then** coordinates and notes persist; if map tiles are unreachable, the manual fallback form still allows saving.
- **Given** a customer links OVO via the demo-safe verification step (zero `"sandbox"` copy) and confirms the modal, **When** saved, **Then** the wallet token encrypts with `AES-256-GCM` AEAD and Checkout displays only the masked phone number.

---

## Epic 3 — Online Pharmacy, Path A Signed E-Prescription, Checkout & Reviews (`M3`: `FR-15`..`FR-28`)

### `US-09` Pharmacy Catalog, Quick Filters, BPOM/CPOB Provenance & *Obat Keras* Guard (`FR-15`, `FR-16`, `FR-17`, `FR-18`)
**As a** Shopper, **I want to** filter medicines by disease/category and *Golongan Obat*, inspect BPOM NIE/CPOB/clinical specs, wishlist items, and see clear guidance on *Obat Keras*, **so that** I buy verified medicines safely.
- **Given** a shopper opens an *Obat Bebas Terbatas* product page, **When** rendered, **Then** the 15-char BPOM NIE badge, CPOB certificate, manufacturer origin, earliest valid batch/expiry, all 7 clinical fields, and the Blue-dot warning/dosage box display.
- **Given** a shopper opens an *Obat Keras* product page without a signed E-Prescription, **When** rendered, **Then** Add to Cart is disabled, the Red `"K"` badge + prescription guidance show, `"Consult Specialist (Discounted Rate)"` routes to matching doctors, and direct `POST /api/cart/items` fails with `403`/`422`.

### `US-10` Cart, Signed E-Prescription Path A Unlock & OTC-Only Coupons (`FR-19`, `FR-20`, `FR-21`, `FR-28`)
**As a** Patient, **I want to** manage my OTC cart, unlock prescribed *Obat Keras* items from my doctor-signed E-Prescription after KYC, and apply 1 OTC coupon, **so that** I can fulfill prescriptions online accurately.
- **Given** a patient holds an `ISSUED_SIGNED` E-Prescription (`< 7 days`) and passes fresh KTP NIK + Face Confirmation, **When** they click `"Order Online (Add to Cart)"`, **Then** the exact prescribed item(s) enter the cart with locked quantity (`<= prescribed_qty`) and doctor STR/SIP verification badge.
- **Given** a cart mixes `Rp 100.000` OTC + `Rp 80.000` prescribed *Obat Keras* and a `10%` OTC coupon is applied, **When** totals calculate, **Then** the discount equals `Rp 10.000` (OTC subtotal only); pure *Obat Keras* carts reject coupons with `422`.

### `US-11` Shipping Selector, Paid-Finality Checkout, Tracking & Verified Reviews (`FR-22`, `FR-23`, `FR-24`, `FR-25`, `FR-26`, `FR-27`)
**As a** Customer, **I want to** choose regular/instant/clinic self-pickup shipping, pay via linked e-wallet/QRIS/VA/Card with double confirmation, track my order, and leave a verified review after completion, **so that** fulfillment is transparent and reliable.
- **Given** a customer confirms the Paid Finality double-confirmation modal and completes payment with an `Idempotency-Key`, **When** settlement confirms, **Then** FEFO batches deduct in deterministic `ORDER BY expiry_date ASC, id ASC FOR UPDATE` order, any linked Path A E-Prescription becomes `CONSUMED_ONLINE`, and duplicate retries do not double-charge.
- **Given** an order is `PENDING_PAYMENT`, **When** the customer cancels unpaid (double-confirmed), **Then** it becomes `CANCELLED_UNPAID` and any still-valid E-Prescription reverts to `ISSUED_SIGNED`; once `PAID`, zero cancel or refund buttons/endpoints exist.
- **Given** a verified signed payment webhook arrives after an unpaid hold expired, **When** processed, **Then** a `PAYMENT_RECONCILIATION_ALERT` logs for Admin Manager review.
- **Given** an order reaches `COMPLETED`, **When** the owner submits a review with a `.jpg` photo (double-confirmed), **Then** it publishes with an EXIF-stripped `.webp` photo and blocks duplicate reviews (`409`).

---

## Epic 4 — 15-Min Specialist Live Chat, Outside-Chat E-Prescriptions & *Obat Keras* KYC (`M4`: `FR-29`..`FR-38`)

### `US-12` Paid Specialist Live Chat, 5-Chat `"Busy"` Cap & *Lembur* (`FR-29`, `FR-30`, `FR-31`, `FR-34`)
**As a** Patient, **I want to** pay for a general or discounted *Obat Keras* specialist live chat (including *lembur* at the normal fee) with clear Paid Finality confirmation, **so that** I can consult a licensed doctor promptly.
- **Given** a doctor is at `4/5` active chats (`WAITING_DOCTOR` + `ACTIVE` + `WRAP_UP`) and two patients pay concurrently, **When** transactions run under `SELECT ... FOR UPDATE`, **Then** one succeeds (`5/5` `"Busy"`) and the other receives `409 Doctor Busy` with zero charge.
- **Given** coupons are submitted on live chat checkout, **When** validated, **Then** the server rejects them (`422`); once `PAID`, zero cancel/refund endpoints exist.

### `US-13` Real-Time 15-Min Live Chat, `.webp` Symptom Images & 24h Auto-Close Valve (`FR-32`, `FR-33`)
**As a** Patient or Doctor, **I want to** exchange encrypted messages and `.webp` symptom photos during a 15-minute consultation that wraps up cleanly via dual agreement, **so that** clinical discussions stay private and structured.
- **Given** a paid chat is in `WAITING_DOCTOR`, **When** the doctor sends their first reply, **Then** `started_at` locks, the `15:00` countdown begins, `.jpg` symptom uploads convert to private EXIF-stripped `.webp`, and at `15:00` the room enters `WRAP_UP`.
- **Given** the doctor double-confirms finished first (`DOCTOR_CLOSE_PENDING`), **When** saved, **Then** the doctor's active chat slot releases immediately and if the patient does not confirm within 24 hours, the session auto-closes as `CLOSED_AUTO_24H` and logs to `Live Chat Audit`.

### `US-14` Account-Bound KTP NIK + Face Confirmation, Outside-Chat E-Prescription & Path B Pickup Slip (`FR-35`, `FR-36`, `FR-37`, `FR-38`)
**As a** Doctor and Patient, **I want** doctors to issue signed multi-item E-Prescriptions outside chat and patients to verify their KTP + Face to activate Path B Offline Pickup Slips, **so that** *Obat Keras* dispensing is strictly controlled.
- **Given** a doctor issues a multi-item E-Prescription from Doctor Workspace (double-confirmed), **When** saved, **Then** an `Ed25519`-signed snapshot (STR/SIP + items/qty, 7-day expiry) appears in the patient's wallet.
- **Given** a patient submits a mismatched 16-digit KTP NIK on a repeat *Obat Keras* E-Prescription, **When** checked against `user_identity_bindings.nik_hmac`, **Then** activation hard-blocks (`KYC_BLOCKED`) with a generic error leaking zero stored NIK digits.
- **Given** a patient passes KYC and chooses Path B (double-confirmed), **When** activated, **Then** FEFO stock reserves atomically, a signed QR + Ref ID slip (zero NIK in QR) generates, Path A permanently disables, and 7-day expiry or voiding restores reserved FEFO stock cleanly.

---

## Epic 5 — 30-Minute Clinic Appointments & Doctor Workspace (`M5`–`M6`: `FR-39`..`FR-49`, `FR-55`)

### `US-15` 30-Minute Clinic Appointment Booking, Doctor Decision & 24h Payment Hold (`FR-39`, `FR-40`, `FR-41`, `FR-42`, `FR-43`)
**As a** Patient, **I want to** request a 30-minute clinic slot at least 2 days ahead, wait for doctor confirmation, and pay within 24 hours, **so that** my in-clinic visit is guaranteed.
- **Given** today is Monday WIB, **When** a patient opens a doctor's calendar, **Then** Monday/Tuesday are disabled, Wednesday onward shows 30-minute slots (`09:00–16:00`, respecting `11:30–13:00` break & manual blocks), and simultaneous requests for the same slot let only one succeed (`409` for the second).
- **Given** a doctor confirms a request, **When** 24 hours pass unpaid, **Then** the slot flips to `EXPIRED_UNPAID` and reopens; if paid within 24h (coupons blocked, Paid Finality double-confirmed), it becomes `CONFIRMED_PAID` with zero cancel/refund UI.

### `US-16` Doctor Workspace: Availability, 5-Chat Inbox, E-Prescriptions, Live Calendar & Manual Blocks (`FR-44`..`FR-49`, `FR-55`)
**As a** Specialist Doctor, **I want** a dedicated Doctor Workspace to toggle `Online`/`Lembur`/`Offline`, manage up to 5 chats, issue signed E-Prescriptions outside chat, upload my signature `.webp`, and manage my 30-minute calendar and manual blocks, **so that** I can control my clinical schedule cleanly.
- **Given** a doctor toggles `OFFLINE -> ONLINE` twice within 1 hour, **When** saved, **Then** availability updates immediately while `"Doctor Online"` alerts respect the 4-hour cooldown.
- **Given** a doctor manually blocks a future 30-minute slot with zero bookings (double-confirmed), **When** saved, **Then** customers cannot book that slot (`409`); blocking cannot overwrite an already `CONFIRMED_PAID` appointment.
- **Given** a doctor is suspended by `ADMIN_MANAGER`, **When** committed, **Then** unpaid appointment requests cancel (`CANCELLED_SYSTEM`) while already-paid chats/appointments remain protected and raise an Admin Manager alert.

---

## Epic 6 — Support Tickets & Categorized Notifications (`M7`: `FR-50`..`FR-54`)

### `US-17` Support Tickets, Status Progress Bar & UU PDP `3 × 24h` Privacy Rights (`FR-50`, `FR-51`)
**As a** Customer, **I want to** submit support tickets (including Privacy/Data Rights requests) and track progress via a visual status bar, **so that** post-payment or privacy issues are resolved transparently.
- **Given** a customer submits a `PRIVACY_DATA_RIGHTS_UUPDP` ticket (double-confirmed), **When** created, **Then** a `3 × 24h` SLA tracker attaches, `ADMIN_MANAGER` is alerted, and the ticket detail shows the 5-step progress bar (`Open -> In Review -> Awaiting Customer -> Resolved -> Closed`).

### `US-18` Categorized Customer & Doctor Notification Bells (`FR-52`, `FR-53`, `FR-54`)
**As a** Customer or Doctor, **I want** categorized notification bells (including `"Doctor Online"` opt-in alerts), **so that** I never miss important orders, chats, or appointments.
- **Given** Customer A opts in to `"Notify When Online"` on a `"Busy"` doctor, **When** that doctor becomes available outside the 4-hour cooldown, **Then** Customer A receives an unread `Doctor Online` alert in their 6-category bell; doctors receive `Live Chat`, `Appointments`, and `System` alerts in their 3-category bell.

---

## Epic 7 — Store Dashboard Accordion Ops, `2B` SEO Gate & Master Data (`M8`: `FR-56`..`FR-70`)

### `US-19` Accordion Store Dashboard Shell, KPI `(i)` Tooltips & Categorized Admin Bells (`FR-56`, `FR-57`, `FR-58`, `FR-70`)
**As a** Staff Member (`BASIC_ADMIN`, `ADMIN_MANAGER`, or `DEVELOPER`), **I want** a hidden `[ADMIN_ROUTE_PREFIX]` dashboard with 7 collapsible accordion categories, adaptive 3–4 card top KPI strips with `(i)` tooltips, and categorized notification bells, **so that** I can monitor operations efficiently.
- **Given** a Guest or Customer visits `[ADMIN_ROUTE_PREFIX]/overview`, **When** requested, **Then** the server returns uniform `404 Not Found` with zero admin bundle leakage.
- **Given** `BASIC_ADMIN` logs in, **When** the sidebar renders, **Then** Governance & Security and Audit Logs accordions are hidden, first-time greeting appears on Overview, and hovering/focusing any KPI `(i)` icon displays a plain-language tooltip.

### `US-20` Orders, Counter Slip Redemption, Couriers, Clinical Ops & Tickets Ops (`FR-59`..`FR-63`, `FR-69`)
**As a** Clinic Operations Staff Member, **I want to** fulfill orders, redeem Path B pickup slips at the counter, update couriers, check in appointments, and resolve support tickets, **so that** daily pharmacy and clinic ops run smoothly.
- **Given** two counter tabs attempt to redeem the same `ACTIVE_PICKUP` slip simultaneously, **When** executed under `SELECT ... FOR UPDATE`, **Then** one transitions to `REDEEMED_OFFLINE` (without exposing raw KTP to `BASIC_ADMIN`) and the second receives `409 Already Redeemed`.
- **Given** `ADMIN_MANAGER` opens Consultations Ops, **When** API returns data, **Then** only operational metadata is returned (zero chat text or `.webp` symptom URLs).
- **Given** a `PAYMENT_RECONCILIATION_ALERT` is open, **When** `ADMIN_MANAGER` records resolution notes (double-confirmed), **Then** it closes and logs to `orders_audit`.

### `US-21` `2B` SEO Articles Editorial Gate, BPOM/CPOB Products, `<=90d` Batches, 5 Master Data Screens & OTC Coupons (`FR-64`..`FR-68`)
**As a** Staff Member, **I want** `BASIC_ADMIN` to draft SEO articles while `ADMIN_MANAGER` approves/publishes them and manages BPOM/CPOB products, `>=6m` batches, 5 Master Data screens, and OTC-only coupons, **so that** catalog and content quality remain high.
- **Given** `BASIC_ADMIN` attempts `PATCH` with `status: "PUBLISHED"` on an SEO article, **When** validated, **Then** the server rejects with `403`; when `ADMIN_MANAGER` publishes it, it goes live and logs to `seo_articles_audit`.
- **Given** `ADMIN_MANAGER` submits a batch with `< 6 months` shelf-life or a malformed BPOM NIE, **When** validated, **Then** the server rejects with `422`; batches `<= 90 days` from expiry trigger persistent KPI alerts and `Inventory Alerts` bell items.
- **Given** `ADMIN_MANAGER` tries to delete a Manufacturer referenced by active products, **When** submitted, **Then** the server blocks deletion with `409 In Use`.

---

## Epic 8 — Governance: Staff, `.pdf` STR/SIP, `5A` PII Requests, PostHog/Reports & 7+1 Audit Logs (`M9`: `FR-71`..`FR-82`)

### `US-22` Staff Provisioning & `.pdf`-Only STR/SIP Credential Upload (`FR-71`, `FR-72`)
**As an** `ADMIN_MANAGER` or `DEVELOPER`, **I want to** provision staff accounts and upload `.pdf`-only STR & SIP files for doctors, **so that** only verified clinicians and staff operate the platform.
- **Given** `ADMIN_MANAGER` uploads a renamed `.png` as a doctor's SIP `.pdf`, **When** inspected server-side, **Then** `%PDF-` magic-byte validation fails closed (`422`).
- **Given** `ADMIN_MANAGER` tries to create or suspend a `DEVELOPER` or `ADMIN_MANAGER` account, **When** submitted, **Then** the server rejects with `403 Forbidden`.

### `US-23` `5A` 15-Minute Single-Record PII Request & `DEVELOPER` Inline Audit (`FR-73`, `FR-74`)
**As an** `ADMIN_MANAGER` or `DEVELOPER`, **I want** audited, privacy-preserving access to customer KTP/face records and (for `DEVELOPER` only) decrypted live chat transcripts inside the same Store Dashboard, **so that** compliance and safety investigations remain accountable.
- **Given** `ADMIN_MANAGER` submits a reason-coded PII Request (double-confirmed), **When** opened, **Then** one customer's record unmasks view-only with a viewer watermark and 15-minute countdown (zero export); after 15 minutes the API returns `403` / masked state.
- **Given** `DEVELOPER` passes step-up auth and enters an inline reason code on a `Live Chat Audit` row, **When** unlocked, **Then** decrypted messages and `.webp` symptom images display read-only inside the same page and an immutable row writes to `developer_access_logs`.

### `US-24` PostHog Free Tier Analytics, Sanitized Exports & 7+1 Immutable Audit Logs (`FR-75`..`FR-82`)
**As an** `ADMIN_MANAGER` or `DEVELOPER`, **I want** PII-scrubbed PostHog funnel analytics, formula-sanitized CSV/HTML-PDF reports, 7 Admin Manager-only immutable audit logs (+ `developer_access_logs`), and UU PDP `3 × 24h` breach tracking, **so that** clinic performance and governance are fully auditable.
- **Given** `ADMIN_MANAGER` exports a CSV report containing a cell starting with `=CMD()`, **When** downloaded, **Then** the cell prefixes with `'=CMD()` and zero raw KTP/chat fields appear.
- **Given** `BASIC_ADMIN` navigates to any of the 7 Audit Log routes, **When** requested, **Then** the server returns `403 Forbidden`; all 7+1 audit tables reject `UPDATE`/`DELETE` at the DB privilege layer.

---

## Traceability Matrix (`FR-01`..`FR-82` -> `US-01`..`US-24` — Zero Orphans)

| Story ID | Covered FRs | Module |
| :--- | :--- | :---: |
| `US-01` | `FR-01`, `FR-02`, `FR-07` | M1 |
| `US-02` | `FR-03` | M1 |
| `US-03` | `FR-04`, `FR-05` | M1 |
| `US-04` | `FR-06` | M1 |
| `US-05` | `FR-08`, `FR-09` | M2 |
| `US-06` | `FR-10`, `FR-11` | M2 |
| `US-07` | `FR-12` | M2 |
| `US-08` | `FR-13`, `FR-14` | M2 |
| `US-09` | `FR-15`, `FR-16`, `FR-17`, `FR-18` | M3 |
| `US-10` | `FR-19`, `FR-20`, `FR-21`, `FR-28` | M3 |
| `US-11` | `FR-22`, `FR-23`, `FR-24`, `FR-25`, `FR-26`, `FR-27` | M3 |
| `US-12` | `FR-29`, `FR-30`, `FR-31`, `FR-34` | M4 |
| `US-13` | `FR-32`, `FR-33` | M4 |
| `US-14` | `FR-35`, `FR-36`, `FR-37`, `FR-38` | M4 |
| `US-15` | `FR-39`, `FR-40`, `FR-41`, `FR-42`, `FR-43` | M5 |
| `US-16` | `FR-44`, `FR-45`, `FR-46`, `FR-47`, `FR-48`, `FR-49`, `FR-55` | M6 |
| `US-17` | `FR-50`, `FR-51` | M7 |
| `US-18` | `FR-52`, `FR-53`, `FR-54` | M7 |
| `US-19` | `FR-56`, `FR-57`, `FR-58`, `FR-70` | M8 |
| `US-20` | `FR-59`, `FR-60`, `FR-61`, `FR-62`, `FR-63`, `FR-69` | M8 |
| `US-21` | `FR-64`, `FR-65`, `FR-66`, `FR-67`, `FR-68` | M8 |
| `US-22` | `FR-71`, `FR-72` | M9 |
| `US-23` | `FR-73`, `FR-74` | M9 |
| `US-24` | `FR-75`, `FR-76`, `FR-77`, `FR-78`, `FR-79`, `FR-80`, `FR-81`, `FR-82` | M9 |