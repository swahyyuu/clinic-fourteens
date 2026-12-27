# `docs/PLAN-2.md` — Clinic Fourteens Iteration 1 Wave Plan (Module Group B)

* **Volume:** `PLAN-2 of 3` (Module Group B Vertical Slices: `Wave 1.5`..`Wave 1.8`)
* **Scope Covered:** **M4–M7 (`FR-29`..`FR-55`, `US-12`..`US-18`)** — 15-Min Specialist Live Chat, Account-Bound KTP/Face KYC, Outside-Chat Signed E-Prescriptions & Path B Pickup Slips, 30-Min Clinic Appointments, Doctor Workspace, Support Tickets & Categorized Notifications
* **Foundation Reference:** Inherits Git/branching (`wave/*` off `release/v1.0.0`), OpSec exclusions, zero-`"sandbox"` guard, and CI rules from [`docs/PLAN-1.md`](./PLAN-1.md).
* **Status:** Locked V1.0 Execution Plan | **Version:** `1.0.0` | **Budget:** **\$0/month (Tier 0)**
* **Linked Specs:** [`docs/PRD-2.md`](./PRD-2.md), [`docs/DESIGN.md`](./DESIGN.md), [`docs/Architecture.md`](./Architecture.md), [`docs/Database.md`](./Database.md), [`docs/stories.md`](./stories.md)

---

## 1. `Wave 1.5` — M4 Paid 15-Min Specialist Live Chat, 5-Chat `"Busy"` Cap, SSE & 24h Auto-Close Valve

* **Branch:** `wave/1.5-live-chat`
* **Mapped Requirements:** `FR-29`..`FR-34` (`US-12`, `US-13`)

### Deliverables

1. **Backend (`modules/live-chat/`):**
   * `POST /api/chats/initiate` (`Idempotency-Key` required):
     * Enforces general specialist fee vs. discounted *Obat Keras* fee (`lembur` outside `09:00–16:00` WIB charges normal fee, zero overtime surcharge).
     * Rejects any coupon code (`422 Unprocessable Entity`).
     * Acquires `SELECT ... FOR UPDATE` on `doctor_profiles`, verifies `availability_status IN ('ONLINE','LEMBUR')`, enforces `11:30–13:00` break block if enabled, recounts active sessions (`WAITING_DOCTOR` + `ACTIVE` + `WRAP_UP`), and aborts fail-closed with `409 Doctor Busy` if `>= 5`.
   * `POST /api/chats/:id/cancel-unpaid` (strictly `PENDING_PAYMENT`; zero post-paid cancel/refund endpoints).
   * `GET /api/chats/:id/stream` (SSE) & `GET/POST /api/chats/:id/messages` (idempotent `client_message_id`, `AES-256-GCM` AEAD encrypted message body) + `POST /api/chats/:id/attachments` (`.webp` pipeline stored outside public webroot, streamed strictly to assigned participants).
   * First doctor reply atomically transitions `WAITING_DOCTOR -> ACTIVE`, sets `started_at = now()` and `consult_end_at = now() + 15 min`; at `15:00` transitions to `WRAP_UP`.
   * `POST /api/chats/:id/close-confirm`: Dual-agreement close (`CLOSED_DUAL`); when doctor confirms first (`DOCTOR_CLOSE_PENDING`), immediately releases the doctor's active chat slot and starts the 24-hour auto-close safety valve (`CLOSED_AUTO_24H` via lazy-on-read + periodic sweep). Writes lifecycle metadata atomically to `live_chat_audit`.
2. **Frontend (`app/(storefront)/consultations/new/`, `app/(storefront)/account/chats/`):**
   * Paid Live Chat checkout with **Paid Finality** `CrudConfirmModal` (`#FFDDAE` notice bar, coupons hidden/blocked, zero `"sandbox"` copy).
   * Calm 3-column Live Chat Room (`DESIGN.md` overrides applied: **zero embedded E-Prescription QR cards or appointment booking widgets inside chat**; standalone link to 30-min Clinic Appointments in sidebar; live `15:00` countdown + `2-min` warning + `WRAP_UP` banner; `"Reconnecting..."` indicator + cursor backfill; double-confirmed `"End Consultation"`).

### Verification Gate (`Wave 1.5`)

* Integration concurrency test proves 2 simultaneous payments at `4/5` active chats result in exactly 1 success (`5/5` `"Busy"`) and 1 `409 Doctor Busy` with zero charge.
* Integration tests verify `422` on live chat coupon, immediate slot release on `DOCTOR_CLOSE_PENDING`, `CLOSED_AUTO_24H` lazy-on-read expiry, AEAD ciphertext in DB, and `403`/`404` when `BASIC_ADMIN`/`ADMIN_MANAGER` probes message endpoints.
* Playwright live chat E2E (start, first reply timer, `.webp` symptom upload, `WRAP_UP`, dual close) + `axe-core` pass in CI.

---

## 2. `Wave 1.6` — M4 Account-Bound KTP/Face KYC, Outside-Chat Signed E-Prescriptions & Path B Pickup Slips

* **Branch:** `wave/1.6-prescriptions-kyc`
* **Mapped Requirements:** `FR-35`..`FR-38` (`US-14`)

### Deliverables

1. **Backend (`modules/prescriptions-kyc/`):**
   * `POST /api/doctor/prescriptions` (Doctor Workspace only, outside chat): Validates linked consultation ownership, `1..10` items (*Obat Keras* + optional companion OTC), live FEFO stock check, builds canonical immutable snapshot (doctor STR/SIP + items/qty + `expires_at = issued_at + 7 days`), signs with `Ed25519` (`PrescriptionSignerAdapter`), sets `consultation_sessions.has_e_prescription = true`, and notifies patient.
   * `POST /api/prescriptions/:id/kyc`: Validates 16-digit Indonesian NIK (`^\d{16}$`), logs `UUPDP_KTP_BIOMETRIC` consent, runs `KycLivenessAdapter` (fail-closed on camera denial). Under `SELECT ... FOR UPDATE` on `users`, binds `nik_hmac` (`HMAC-SHA256`) + `AES-256-GCM` NIK & face payloads (`face_retention_until = now() + 1 year`) on first request; enforces exact `nik_hmac` match on every repeat *Obat Keras* request, returning a generic mismatch error leaking **zero stored NIK digits** and logging `kyc_verification_attempts`.
   * `POST /api/prescriptions/:id/activate-pickup` (**Path B**): Acquires `SELECT ... FOR UPDATE` on `e_prescriptions` and unexpired `product_batches` (`ORDER BY expiry_date ASC, id ASC FOR UPDATE`), reserves FEFO stock, transitions `ISSUED_SIGNED -> ACTIVE_PICKUP` (permanently disabling Path A), and generates signed QR payload (`pickup_ref_id` + HMAC tag, **zero NIK or patient name in QR**).
   * `POST /api/doctor/prescriptions/:id/void` & 7-day expiry sweep (`EXPIRED_7D`): Restores reserved FEFO stock cleanly with zero monetary refund flow.
2. **Frontend (`app/(storefront)/account/prescriptions/[id]/kyc/`, `.../slip/`):**
   * Account-bound KTP NIK re-entry + Face Confirmation liveness flow with UU PDP consent checkbox and fail-closed camera troubleshooting guide.
   * Path B Offline Pickup Slip page displaying signed QR code, opaque Ref ID, 7-day countdown, prescribed items, and Clinic Fourteens counter hours (`Cache-Control: no-store`).

### Verification Gate (`Wave 1.6`)

* Integration tests verify first-time KTP binding race safety, repeat NIK mismatch hard-block with zero stored digits leaked, `Ed25519` tamper rejection, mutually exclusive Path A vs. Path B lock, and FEFO stock restoration on `EXPIRED_7D` / `VOIDED`.
* Playwright POM **J6** (*Obat Keras* product -> discounted live chat -> Doctor Workspace signed E-Prescription -> KTP/Face KYC -> Path B Offline Pickup Slip) + `axe-core` pass in CI.

---

## 3. `Wave 1.7` — M5 30-Min Clinic Appointments & M6 Doctor Workspace

* **Branch:** `wave/1.7-appointments-doctor-workspace`
* **Mapped Requirements:** `FR-39`..`FR-49`, `FR-55` (`US-15`, `US-16`)

### Deliverables

1. **Backend (`modules/appointments/` + `modules/doctor-workspace/`):**
   * `GET /api/public/doctors/:id/slots`: Generates 30-min WIB slots (`09:00–16:00`, `11` slots with `11:30–13:00` break blocked or `14` slots open), excludes `< today_wib + 2 calendar days`, manual doctor blocks, and active bookings.
   * `POST /api/appointments` (`Idempotency-Key`): Enforces `>= 2d` WIB advance rule and partial unique index on `(doctor_id, slot_start_at)` (`409 Slot Unavailable` on concurrent clash).
   * `POST /api/doctor/appointments/:id/decision`: Confirm (`AWAITING_PAYMENT_24H`, `payment_expires_at = now() + 24h`) or Decline (`DECLINED`, frees slot immediately); lazy-on-read + periodic sweep expires unpaid holds (`EXPIRED_UNPAID`).
   * `POST /api/appointments/:id/pay` (coupons rejected `422`, Paid Finality -> `CONFIRMED_PAID`) & `POST /api/appointments/:id/cancel-unpaid` (unpaid only).
   * Doctor Workspace APIs: `PATCH /api/doctor/availability` (`ONLINE`/`LEMBUR`/`OFFLINE` with 4-hour `"Doctor Online"` cooldown under `FOR UPDATE`), `GET /api/doctor/chats`, `POST /api/doctor/signature` (`.webp` pipeline), `GET /api/doctor/calendar`, `POST/DELETE /api/doctor/blocks[/:id]` (blocks dates/slots even with zero bookings; cannot overwrite `CONFIRMED_PAID`), and `FR-55` doctor deactivation paid-session protection hook.
2. **Frontend (`app/(storefront)/doctors/[id]/book/`, `account/appointments/`, `app/(doctor)/doctor/workspace/`):**
   * 30-min Appointment Slot Picker (`< 2d` dates disabled), Patient Appointments history with live 24h payment hold countdown, Paid Finality double-confirmation modal, and unpaid-only cancel.
   * Doctor Workspace shell (strict `DOCTOR` guard + `"Switch to Storefront"` retaining `"Doctor"` badge): `N/5` load meter, `Online`/`Lembur`/`Offline` toggle, 5-chat multi-pane inbox (with `"Issue E-Prescription"` outside-chat handoff), Outside-Chat E-Prescription tool + `.webp` signature upload, and Live 30-Min Appointment Calendar with `11:30–13:00` break toggle & manual date/slot blocking.

### Verification Gate (`Wave 1.7`)

* Integration concurrency tests verify 30-min slot double-booking rejection (`409`), `< 2d` WIB rejection (`422`), 24h hold expiry reopening slot, coupon rejection (`422`), 4-hour `"Doctor Online"` cooldown suppression, and `FR-55` paid-session preservation on doctor suspension.
* Playwright POM **J7** (`5/5` `"Busy"` cap + *lembur* + `"Doctor Online"` alert) & **J8** (30-min appointment request -> doctor confirm -> 24h hold -> Paid Finality checkout) + `axe-core` pass in CI.

---

## 4. `Wave 1.8` — M7 Support Tickets (UU PDP `3 × 24h` SLA) & Categorized Notifications

* **Branch:** `wave/1.8-tickets-notifications`
* **Mapped Requirements:** `FR-50`..`FR-54` (`US-17`, `US-18`)

### Deliverables

1. **Backend (`modules/tickets-notifications/`):**
   * `GET/POST /api/tickets[/:id]` & `POST /api/tickets/:id/replies` (with optional `.webp` evidence attachments): Auto-sets `sla_due_at = created_at + 72 hours` (`3 × 24h`) on `PRIVACY_DATA_RIGHTS_UUPDP` tickets and alerts `ADMIN_MANAGER`/`DEVELOPER`; customer reply on `AWAITING_CUSTOMER` transitions back to `IN_REVIEW`. Uniform `404` on non-owned ticket IDs.
   * `GET /api/notifications` & `PATCH /api/notifications/read`: Categorized feeds — Customer (6 tabs: `Orders`, `Appointments`, `Live Chat`, `Doctor Online`, `Tickets`, `Promos`) and Doctor (3 tabs: `Live Chat`, `Appointments`, `System`).
   * `POST /api/doctors/:id/follow-online`: Opt-in `"Notify When Online"` toggle wired to the doctor's 4-hour cooldown fan-out.
2. **Frontend (`app/(storefront)/account/tickets/`, `account/notifications/`, `doctor/workspace/notifications/`):**
   * Support Ticket creation modal (double-confirmed), Ticket Detail with 5-step visual status progress bar (`Open -> In Review -> Awaiting Customer -> Resolved -> Closed`) and `3 × 24h` UU PDP SLA badge.
   * Categorized Customer & Doctor notification bell popovers with per-category unread counts and dedicated notification center pages.

### Verification Gate (`Wave 1.8`)

* Integration tests verify `3 × 24h` SLA attachment on `PRIVACY_DATA_RIGHTS_UUPDP`, uniform `404` on cross-user ticket probes, and categorized unread counts.
* Playwright POM **J9** (`SupportTicketsPage -> CreateTicketModal -> TicketDetailPage` progress bar + categorized notification bell) + `axe-core` pass in CI.