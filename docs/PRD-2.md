# `docs/PRD-2.md` — Clinic Fourteens (Module Group B: Clinical Care, Doctor Mode & Support)

* **Volume:** `PRD-2 of 3` (Module Group B: Specialist Live Chat, Doctor-Signed E-Prescriptions & *Obat Keras* KYC, 30-Min Clinic Appointments, Doctor Workspace, Support Tickets & Categorized Notifications)
* **Foundation Reference:** Inherits App Category (**Healthcare / Telemedicine & Regulated E-Commerce**), Problem Statement, 6-Part JTBD, Global OKRs, Global Scope/Non-Goals, 6-Role Master Permissions Matrix, and Global NFRs (`NFR-01`..`NFR-04`) from [`docs/PRD-1.md`](./PRD-1.md).
* **Status:** Locked V1.0 Kickoff Baseline | **Version:** `1.0.0` | **Region & Budget:** Indonesia — IDR (`Rp`), `Asia/Jakarta` (WIB) | **\$0/month Free-Cost Target** | **Zero `"sandbox"` UI Copy**

---

## 1. Core User Journeys — Module Group B (1:1 Playwright POM Mapping)

1. **J6 — Discounted *Obat Keras* Live Chat -> Signed E-Prescription -> Path B Offline Pickup Slip (`ProductDetailPage -> LiveChatCheckoutModal -> LiveChatRoomPage -> DoctorRxIssuancePage -> PrescriptionDetailPage -> KycVerificationModal -> PickupSlipPage`):** Patient clicks **"Consult Specialist (Discounted Rate)"** on an *Obat Keras* product, confirms the Paid Finality double-confirmation modal, completes payment, chats for up to 15 minutes (sending text + optional `.webp` symptom photo), wraps up and dual-closes the chat. Outside the chat, the doctor issues a cryptographically signed multi-item E-Prescription from the Doctor Workspace. The patient opens the E-Prescription, passes fresh 16-digit KTP NIK re-entry + Face Confirmation, selects **Path B (Offline Clinic Pickup)**, and receives a signed QR + opaque Reference ID slip valid for 7 days.
2. **J7 — 5-Chat `"Busy"` Cap, *Lembur* & `"Doctor Online"` Alert (`DoctorWorkspacePage -> DoctorDirectoryPage -> NotificationBell`):** When a doctor reaches `5/5` active chats (`WAITING_DOCTOR` + `ACTIVE` + `WRAP_UP`), the directory marks them `"Busy"` and blocks new chat payments. A waiting patient clicks `"Notify When Online"`. When the doctor finishes a chat (entering `DOCTOR_CLOSE_PENDING`, releasing the slot immediately) or toggles **`Online (Lembur)`** outside `09:00–16:00` WIB at the normal consultation fee, opted-in patients receive a `"Doctor Online"` notification (subject to a 4-hour cooldown per doctor).
3. **J8 — 30-Minute Clinic Appointment Request, Doctor Approval & 24h Payment Hold (`DoctorProfilePage -> AppointmentBookingPage -> DoctorCalendarPage -> AppointmentPaymentModal -> AppointmentDetailPage`):** Patient selects a 30-minute slot `>= 2 calendar days` ahead (`09:00–16:00` WIB, excluding blocked `11:30–13:00` break or manual doctor blocks), submits an unpaid request (`PENDING_DOCTOR_CONFIRM`), doctor confirms from the Live Appointment Calendar (`AWAITING_PAYMENT_24H`), and patient completes payment within 24 hours (coupons blocked, Paid Finality double confirmation -> `CONFIRMED_PAID`).
4. **J9 — Customer Support Ticket & UU PDP Privacy/Data Rights Request (`SupportTicketsPage -> CreateTicketModal -> TicketDetailPage`):** Customer submits a post-payment issue or a **Privacy / Data Rights** request (`3 × 24h` UU PDP SLA tracker), uploads optional `.webp` evidence, and tracks resolution via the visual status progress bar.

---

## 2. Functional Requirements — Module Group B (`FR-29`..`FR-55`)

### M4. 15-Min Specialist Live Chat, Outside-Chat Signed E-Prescription & *Obat Keras* KYC (`FR-29`..`FR-38`)

#### `FR-29` Specialist Live Chat Initiation, Pricing & Paid-Finality Double Confirmation (`P0`)
* **Actors:** Customer/Patient, Doctor *(storefront mode)*
* **Inputs & Validation:** Opaque `doctor_id`, `consultation_type` (`GENERAL_SPECIALIST` | `OBAT_KERAS_PRODUCT`), optional `trigger_product_id` (required when `OBAT_KERAS_PRODUCT`), payment method (`LINKED_EWALLET`, `QRIS`, `BANK_VA`, `CARD`), mandatory `Idempotency-Key` (UUIDv4), and **mandatory CRUD double-confirmation modal** before payment.
* **Business Rules:**
  * **Pricing:** Uses the doctor's standard consultation fee (`Rp`) for `GENERAL_SPECIALIST` and the doctor's **lower discounted rate** for `OBAT_KERAS_PRODUCT`. **`Lembur`** (outside `09:00–16:00` WIB) charges the **exact normal consultation fee** (zero overtime surcharge).
  * **Coupons Strictly Blocked:** Server rejects any coupon code submitted on live chat checkout (`422 Unprocessable Entity`).
  * **Double-Confirmation Modal:** Displays doctor name, specialty, consultation type, exact IDR fee, 15-minute active consultation duration, and the **Paid Finality Notice** (*"Once payment is completed, live chat consultations cannot be cancelled or refunded in Clinic Fourteens"*).
  * **No Direct Doctor–Patient Payments:** All fees settle centrally through Clinic Fourteens.
* **Acceptance Criteria:**
  * **Given** a customer initiates an *Obat Keras* chat with an online doctor (`< 5` active chats), **When** they confirm the double-confirmation modal and complete payment, **Then** the discounted fee is charged, coupons are unavailable, and a `WAITING_DOCTOR` chat session is created.
  * **Given** a client attempts to apply an OTC coupon to a live chat payment request, **When** submitted to the API, **Then** the server rejects it with `422`.

#### `FR-30` Transactional 5-Active-Chat Cap (`"Busy"`) & Slot Release (`P0`)
* **Actors:** Customer/Patient, Doctor, System
* **Inputs & Validation:** Concurrent live chat payment requests targeting the same `doctor_id`.
* **Business Rules:**
  * Active chat load counts sessions strictly in **`WAITING_DOCTOR` + `ACTIVE` + `WRAP_UP`**.
  * Checkout payment acquires a transactional row lock (`SELECT ... FOR UPDATE`) on `doctor_profiles`, recounts active sessions, and commits only if `active_count < 5`; otherwise aborts fail-closed with `409 Doctor Busy` and zero charge.
  * At `5/5`, the doctor's public status switches to **`"Busy"`** and new chat payments are blocked.
  * **Immediate Slot Release on Doctor Finish:** Once the doctor confirms finished (entering `DOCTOR_CLOSE_PENDING` with the 24-hour patient safety timer), that active slot releases immediately so unresponsive patients cannot freeze a doctor at `"Busy"` for 24 hours.
* **Acceptance Criteria:**
  * **Given** a doctor is at `4/5` active chats and two patients submit payment simultaneously, **When** both transactions execute, **Then** exactly one succeeds (`5/5` `"Busy"`) and the second receives `409 Doctor Busy` with zero charge.
  * **Given** a doctor at `5/5` marks one chat finished (`DOCTOR_CLOSE_PENDING`), **When** the directory refreshes, **Then** active load drops to `4/5` and the doctor is bookable again.

#### `FR-31` Live Chat Schedule, *Lembur* Mode & `11:30–13:00` Break Enforcement (`P0`)
* **Actors:** Doctor, Customer/Patient, System
* **Inputs & Validation:** Evaluated canonically in `Asia/Jakarta` (WIB).
* **Business Rules:**
  * Regular consultation hours are `09:00–16:00` WIB.
  * Break window `11:30–13:00` WIB is controlled by the doctor's toggle: when blocked, new live chat initiations are paused during `11:30–13:00` (existing `ACTIVE` chats continue uninterrupted).
  * Outside `09:00–16:00` WIB, a doctor may toggle **`lembur` (overtime)** strictly for **Live Chat only** at the **normal consultation fee** (never opens clinic appointment slots outside `09:00–16:00`).
* **Acceptance Criteria:**
  * **Given** the time is `20:00` WIB and a doctor enables `lembur`, **When** a customer views the directory, **Then** the doctor shows `Online (Lembur)` at the normal fee for Live Chat while Clinic Appointments remain restricted to `09:00–16:00`.

#### `FR-32` Real-Time Live Chat Messaging, `.webp` Symptom Images & 15-Min `Wrap-Up` Timer (`P0`)
* **Actors:** Customer/Patient, Doctor
* **Inputs & Validation:** Text message (`1–2000` chars, sanitized plain text), optional symptom image upload (`<= 5 MB`, JPEG/PNG/WebP only -> magic-byte validated, EXIF-stripped `.webp`), `client_message_id` (UUIDv4 for idempotent reconnect delivery).
* **Business Rules:**
  * **15-Minute Consultation Timer (`1B`):** Starts strictly when the **doctor sends their first reply** (`WAITING_DOCTOR -> ACTIVE`, setting `started_at = now()` and `consult_end_at = now() + 15 min`). Patients never lose paid minutes while waiting for the doctor to join.
  * At `13:00` elapsed, both participants see a subtle **2-minute remaining** notice. At `15:00` elapsed, the session transitions to **`WRAP_UP`** mode, prompting dual-agreement closure while allowing a final wrap-up note.
  * **Strict Scope Boundary:** Zero payment agreement widgets and zero embedded clinic appointment booking cards appear inside the chat thread.
  * **Reconnect Resilience:** If real-time WebSocket/SSE drops, UI displays `"Reconnecting..."`, falls back to idempotent HTTP send, and syncs missed messages cleanly via cursor (`after=<message_id>`).
  * **Encryption & Privacy Wall:** Message bodies are encrypted at rest with **AEAD (`AES-256-GCM`/`ChaCha20-Poly1305`)**; symptom `.webp` images live outside public webroot and stream only to assigned participants (or audited `DEVELOPER`). `BASIC_ADMIN` and `ADMIN_MANAGER` never have access to message bodies or symptom images.
* **Acceptance Criteria:**
  * **Given** a paid chat is in `WAITING_DOCTOR`, **When** the doctor sends the first reply, **Then** status becomes `ACTIVE`, the `15:00` countdown begins, and the patient can upload a `.jpg` symptom photo that stores as EXIF-stripped `.webp`.
  * **Given** `15:00` elapses on an `ACTIVE` chat, **When** the timer expires, **Then** the room enters `WRAP_UP` prompting dual closure without abruptly losing the final doctor guidance.

#### `FR-33` Dual-Agreement Chat Closure, Double Confirmation & 24-Hour Auto-Close Safety Valve (`P0`)
* **Actors:** Doctor, Customer/Patient, System Sweep
* **Inputs & Validation:** Action `"Mark Consultation Finished"` / `"Confirm Close Chat"`, gated by **CRUD double-confirmation modal** for both parties.
* **Business Rules:**
  * A chat closes cleanly as `CLOSED_DUAL` only when **both** doctor and patient confirm closure with double confirmation.
  * If the **doctor** confirms closure first -> `DOCTOR_CLOSE_PENDING` (`doctor_closed_at = now()`), immediately releasing the doctor's 5-chat active slot and starting the **24-hour auto-close safety valve**.
  * If the patient does not confirm within 24 hours, the session automatically transitions to **`CLOSED_AUTO_24H`** (enforced via lazy-on-read check + periodic sweep).
  * If the **patient** confirms first -> `PATIENT_CLOSE_PENDING` (awaits doctor's confirmation; patient cannot unilaterally trigger auto-close).
  * Every lifecycle timestamp (start, first reply, `WRAP_UP`, who requested/confirmed close first, dual-close vs. `CLOSED_AUTO_24H`) writes immutably to the **Admin Manager-only `Live Chat Audit`** (`PRD-3.md`).
* **Acceptance Criteria:**
  * **Given** a doctor confirms closure first and the patient never replies, **When** `24 hours` elapse after `doctor_closed_at`, **Then** the session transitions to `CLOSED_AUTO_24H`, becomes read-only, and records the auto-close event in `Live Chat Audit`.

#### `FR-34` Unpaid-Only Live Chat Cancellation & Paid Finality (`P0`)
* **Actors:** Customer/Patient, System Sweep
* **Inputs & Validation:** `"Cancel Unpaid Consultation"` strictly when `status = 'PENDING_PAYMENT'`, double-confirmed.
* **Business Rules:** Unpaid sessions can be cancelled or auto-expire (`EXPIRED_UNPAID`). Once `PAID` (`WAITING_DOCTOR` or later), **zero cancellation or refund buttons or API endpoints exist**; if a doctor becomes unavailable while a paid chat is in `WAITING_DOCTOR`, the patient routes to Support Tickets and Admin Manager is alerted automatically.
* **Acceptance Criteria:**
  * **Given** a live chat is `WAITING_DOCTOR` or `ACTIVE`, **When** the patient opens session options, **Then** no cancel or refund button renders and any forged cancel request returns `409 Conflict`.

#### `FR-35` Account-Bound 16-Digit KTP NIK Re-Entry & Face Confirmation Liveness Gate (`P0`)
* **Actors:** Customer/Patient
* **Inputs & Validation:** 16-digit Indonesian NIK (`^\d{16}$`), explicit **UU PDP Specific Personal Data consent** checkbox (versioned & logged), and browser camera **Face Confirmation liveness check** (with deterministic demo-safe pass/mismatch test paths and **zero `"sandbox"` labels**).
* **Business Rules:**
  * Required on **every** *Obat Keras* E-Prescription fulfillment — both **Path A (Online Cart Checkout)** and **Path B (Offline Clinic Pickup Slip)** — whenever the E-Prescription contains `>= 1` *Obat Keras* item.
  * **First-Time Account Binding:** Under transactional `SELECT ... FOR UPDATE` on `users`, the first passing verification binds a keyed **`HMAC-SHA256` NIK hash** plus **AEAD-encrypted NIK & face verification payload** to `user_identity_bindings(user_id)`.
  * **Mandatory Re-Entry & Strict Match:** Every subsequent *Obat Keras* order requires fresh KTP NIK re-entry + Face Confirmation. Re-entered NIK hash must match the account-bound hash; mismatches or failed liveness **hard-block** order/slip activation (`KYC_BLOCKED`), return a generic error leaking **zero stored NIK digits**, rate-limit retries, and log the failed attempt for Admin Manager escalation visibility.
  * **Camera Failure (Fail-Closed):** Denied camera permission or missing webcam displays troubleshooting steps and blocks bypassing KYC.
* **Acceptance Criteria:**
  * **Given** a patient submits their first *Obat Keras* E-Prescription with a valid 16-digit NIK and passes Face Confirmation, **When** verified, **Then** the keyed HMAC hash and AEAD ciphertext bind to their account and fulfillment unlocks.
  * **Given** the same patient submits a second *Obat Keras* E-Prescription with a different 16-digit NIK, **When** submitted, **Then** the server blocks activation (`403/422`) with a generic mismatch message leaking zero digits of the stored NIK.

#### `FR-36` Outside-Chat Doctor-Signed E-Prescription Issuance (`2A`, Multi-Item) (`P0`)
* **Actors:** Doctor
* **Inputs & Validation:** Accessed strictly from the **Doctor Workspace** (outside the live chat stream). Links to an opaque `consultation_session_id` owned by the doctor; `1..10` line items supporting ***Obat Keras* items and/or optional companion OTC items** (`product_id`, `prescribed_qty`, dosage & administration instructions `5–300` chars); clinical notes (`<= 500` chars); **mandatory CRUD double-confirmation modal** on Issue.
* **Business Rules:**
  * Checks live unexpired FEFO stock availability at issuance (warns if stock is low/unavailable).
  * Builds an immutable canonical snapshot (`prescription_id`, `consultation_session_id`, `patient_user_id`, `doctor_user_id`, doctor **STR** + Clinic Fourteens **SIP** numbers & expiry, items, exact quantities, `issued_at`, `expires_at = issued_at + 7 calendar days`) and signs it cryptographically (**`Ed25519`** with `key_id` rotation or keyed **`HMAC-SHA256`**).
  * Attaches the doctor's optional uploaded handwritten signature `.webp` stamp (or falls back to a crisp typed credential stamp).
  * Notifies the patient immediately under `Live Chat` / `Orders` notifications and updates the `Live Chat Audit` metadata flag (`has_e_prescription = true`).
* **Acceptance Criteria:**
  * **Given** a doctor selects a completed/active consultation in Doctor Workspace, adds `1x Amoxicillin 500mg` (*Obat Keras*) + `1x Paracetamol 500mg` (OTC) with dosage notes, and confirms Issue, **When** saved, **Then** a signed `ISSUED_SIGNED` E-Prescription valid for 7 days appears in the patient's wallet with verified STR/SIP snapshot and cryptographic signature.

#### `FR-37` Path B — Offline Pharmacy Pickup Slip Generation (QR + Ref ID & FEFO Reservation) (`P0`)
* **Actors:** Customer/Patient
* **Inputs & Validation:** Opaque `prescription_id` in `ISSUED_SIGNED` state (`expires_at > now()`); KYC verification token (required if `has_obat_keras = true`); **mandatory CRUD double-confirmation modal** confirming Path B selection (mutually exclusive with Path A Online Cart).
* **Business Rules:**
  * Acquires `SELECT ... FOR UPDATE` on `e_prescriptions` and candidate unexpired `product_batches` (`ORDER BY expiry_date ASC, id ASC FOR UPDATE`).
  * Transitions `e_prescription` to **`ACTIVE_PICKUP`** (permanently disabling Path A `"Order Online"`), **reserves FEFO stock**, and generates a **Signed Offline Pickup Slip** containing an opaque `pickup_ref_id` + scannable QR code (`Ref ID` + HMAC tag — **zero KTP NIK or patient name embedded in QR payload**).
  * Displays clinic counter address, hours, 7-day expiry countdown, and prescribed items.
* **Acceptance Criteria:**
  * **Given** a patient passes KYC on a signed E-Prescription and chooses Path B, **When** confirmed, **Then** FEFO stock reserves atomically, a QR + Ref ID slip renders with zero NIK in the QR string, and Path A Online Cart is permanently disabled for that prescription.

#### `FR-38` E-Prescription 7-Day Expiry, Doctor/Manager Voiding & Stock Restoration (`P0`)
* **Actors:** Doctor, `ADMIN_MANAGER`, `DEVELOPER`, System Sweep
* **Inputs & Validation:** `"Void Prescription / Slip"` (with mandatory reason, double-confirmed) strictly while status is `ISSUED_SIGNED`, `PENDING_KYC`, or `ACTIVE_PICKUP` (cannot void `CONSUMED_ONLINE` or `REDEEMED_OFFLINE`).
* **Business Rules:**
  * Unfulfilled prescriptions/slips auto-expire at `issued_at + 7 calendar days` (`EXPIRED_7D`, enforced via lazy-on-read + periodic sweep).
  * Both `EXPIRED_7D` and `VOIDED` atomically restore any FEFO stock reserved under `ACTIVE_PICKUP` with **zero monetary refund flow** and notify the patient.
* **Acceptance Criteria:**
  * **Given** an `ACTIVE_PICKUP` slip passes 7 days unredeemed, **When** looked up at the clinic counter or swept, **Then** status flips to `EXPIRED_7D`, counter redemption is blocked (`409`), and reserved FEFO stock returns to available inventory.

---

### M5. 30-Minute Clinic Appointments (`FR-39`..`FR-43`)

#### `FR-39` 30-Minute Clinic Appointment Slot Discovery (`>= 2 Days` Advance Rule) (`P0`)
* **Actors:** Guest, Customer/Patient, Doctor *(storefront mode)*
* **Inputs & Validation:** Opaque `doctor_id`, target `slot_date` (`YYYY-MM-DD` evaluated in `Asia/Jakarta` WIB).
* **Business Rules:**
  * Generates **30-minute slots** strictly within `09:00–16:00` WIB (`09:00`, `09:30`, `10:00`, `10:30`, `11:00`, `[11:30, 12:00, 12:30 if break toggle open]`, `13:00`, `13:30`, `14:00`, `14:30`, `15:00`, `15:30` -> **11 slots/day** with break blocked, **14 slots/day** with break open).
  * **Advance Booking Rule:** Dates `< today_wib + 2 calendar days` are disabled in the calendar picker and rejected server-side (`422`).
  * Excludes manually doctor-blocked dates/slots and already-held slots (`PENDING_DOCTOR_CONFIRM`, `AWAITING_PAYMENT_24H`, `CONFIRMED_PAID`, `CHECKED_IN`).
* **Acceptance Criteria:**
  * **Given** today is Monday in WIB, **When** a patient opens a doctor's appointment calendar, **Then** Monday and Tuesday are disabled, Wednesday onward shows valid 30-minute slots (`09:00–16:00`), and `11:30–13:00` is hidden if the doctor's break is blocked.

#### `FR-40` Appointment Request Submission & Concurrency Slot Lock (`P0`)
* **Actors:** Customer/Patient, Doctor *(storefront mode)*
* **Inputs & Validation:** `doctor_id`, `slot_start_at` (valid 30-min WIB boundary `>= 2d` ahead), brief visit reason (`10–300` chars), mandatory `Idempotency-Key`, **CRUD double-confirmation modal** on Request.
* **Business Rules:**
  * Unpaid request (`PENDING_DOCTOR_CONFIRM`) — **no payment taken before doctor confirms**.
  * Protected by a DB unique partial index on `(doctor_id, slot_start_at)` for active statuses plus `SELECT ... FOR UPDATE` on doctor schedule blocks so two patients cannot book the same 30-minute slot or book a slot the doctor just blocked.
  * Sends an instant `Appointments` notification to the doctor.
* **Acceptance Criteria:**
  * **Given** two patients request the same Wednesday `10:00` WIB 30-minute slot simultaneously, **When** both execute, **Then** one enters `PENDING_DOCTOR_CONFIRM` and the other receives `409 Slot Unavailable`.

#### `FR-41` Doctor Confirm / Decline & 24-Hour Payment Hold Window (`P0`)
* **Actors:** Doctor, System Sweep
* **Inputs & Validation:** Doctor action `CONFIRM` or `DECLINE` (optional short decline note `<= 200` chars), gated by **CRUD double-confirmation modal**.
* **Business Rules:**
  * **Confirm:** Transitions `PENDING_DOCTOR_CONFIRM -> AWAITING_PAYMENT_24H`, sets `payment_expires_at = now() + 24 hours`, holds the slot exclusively, and notifies the patient with a live 24-hour countdown.
  * **Decline:** Transitions immediately to `DECLINED`, releases the 30-minute slot back to the bookable pool, and notifies the patient with any doctor note.
  * **Auto-Expiry:** If unpaid at `payment_expires_at`, transitions to `EXPIRED_UNPAID` (lazy-on-read + periodic sweep) and releases the slot automatically.
* **Acceptance Criteria:**
  * **Given** a doctor confirms a patient's request at `10:00` WIB, **When** 24 hours pass without payment, **Then** the appointment flips to `EXPIRED_UNPAID` and the 30-minute slot reopens for booking.

#### `FR-42` Clinic Appointment Payment (Coupons Blocked & Paid Finality) (`P0`)
* **Actors:** Customer/Patient, Doctor *(storefront mode)*
* **Inputs & Validation:** Opaque `appointment_id` strictly in `AWAITING_PAYMENT_24H` with `payment_expires_at > now()`, payment method (`LINKED_EWALLET`, `QRIS`, `BANK_VA`, `CARD`), `Idempotency-Key`, **mandatory Paid Finality double-confirmation modal**.
* **Business Rules:**
  * **Coupons Strictly Blocked:** Server rejects any coupon code on appointment payment (`422`).
  * Acquires `SELECT ... FOR UPDATE` on `appointments` checking `status = 'AWAITING_PAYMENT_24H' AND payment_expires_at > now()` before settling to **`CONFIRMED_PAID`**.
  * Once `CONFIRMED_PAID`, **zero cancellation or refund UI/API exists**; reschedule requests route to Support Tickets.
* **Acceptance Criteria:**
  * **Given** a patient pays within the 24-hour window and confirms the Paid Finality modal, **When** payment succeeds, **Then** status becomes `CONFIRMED_PAID`, coupons remain blocked, and no cancel/refund button appears.

#### `FR-43` Unpaid-Only Appointment Cancellation & Patient Appointment History (`P0`)
* **Actors:** Customer/Patient, Doctor *(storefront mode)*
* **Inputs & Validation:** Route `/account/appointments` and `/account/appointments/:opaqueAppointmentId`; `"Cancel Unpaid Request"` strictly on `PENDING_DOCTOR_CONFIRM` or `AWAITING_PAYMENT_24H`, double-confirmed.
* **Business Rules:** Cancelling an unpaid appointment transitions it to `CANCELLED_UNPAID` and releases the 30-minute slot immediately. Paid appointments (`CONFIRMED_PAID`, `CHECKED_IN`, `COMPLETED`, `NO_SHOW`) display clinic check-in reference, doctor info, and `"Need Help? Open Support Ticket"`.
* **Acceptance Criteria:**
  * **Given** an appointment is `AWAITING_PAYMENT_24H`, **When** the patient confirms `"Cancel Unpaid Request"`, **Then** status becomes `CANCELLED_UNPAID` and the slot returns to the bookable pool.

---

### M6. Doctor Workspace (`FR-44`..`FR-49`)

#### `FR-44` Doctor Workspace Shell, Role Guard & Storefront Mode Switch (`P0`)
* **Actors:** Doctor
* **Inputs & Validation:** Route `/doctor/workspace/*` (requires authenticated `DOCTOR` role; guests/customers receive `403`/`404` stealth guard).
* **Business Rules:** Dedicated operational workspace with tabs/sections for **Live Chat Queue (X/5)**, **E-Prescription Issuance**, **Live Appointment Calendar**, **Availability & Schedule Controls**, and **Doctor Notifications**, plus a one-click `"Switch to Storefront"` link (retaining the `"Doctor"` badge).
* **Acceptance Criteria:**
  * **Given** a regular customer navigates directly to `/doctor/workspace`, **When** the guard evaluates, **Then** access is denied with zero doctor data rendered.

#### `FR-45` Doctor Online / *Lembur* / Offline Toggle & Active Load Meter (`P0`)
* **Actors:** Doctor
* **Inputs & Validation:** Availability state toggle (`ONLINE`, `LEMBUR` [allowed outside `09:00–16:00` WIB], `OFFLINE`); **double-confirmation modal** when switching `OFFLINE` while active chats exist (warns that existing active chats must still be completed).
* **Business Rules:** Displays live `Active Chats: N / 5` meter (auto-badged `"Busy"` at `5/5`). Switching from `OFFLINE` -> `ONLINE` or `LEMBUR` triggers `"Doctor Online"` notification fan-out to opted-in/following patients, guarded by a **4-hour cooldown per doctor** under `SELECT ... FOR UPDATE` on `doctor_profiles`.
* **Acceptance Criteria:**
  * **Given** a doctor toggles from `OFFLINE` to `ONLINE` twice within 1 hour, **When** the second toggle occurs, **Then** availability updates immediately but duplicate `"Doctor Online"` notifications are suppressed by the 4-hour cooldown.

#### `FR-46` Doctor 5-Chat Live Workspace & Consultation Wrap-Up Controls (`P0`)
* **Actors:** Doctor
* **Inputs & Validation:** Multi-pane inbox listing up to 5 concurrent active chats (`WAITING_DOCTOR`, `ACTIVE`, `WRAP_UP`) plus read-only history of closed chats.
* **Business Rules:** Highlights `WAITING_DOCTOR` sessions awaiting first reply (prominently noting that the 15-min timer starts on first reply), shows live `15:00` countdown per active chat, renders patient `.webp` symptom images securely, provides `"Mark Consultation Finished"` (double-confirmed -> `DOCTOR_CLOSE_PENDING` / `CLOSED_DUAL`), and displays a quick link `"Issue E-Prescription for This Consultation"` that opens the outside-chat E-Prescription tool pre-filled with the consultation Ref ID.
* **Acceptance Criteria:**
  * **Given** a doctor has 3 active chats, **When** they open the Doctor Workspace, **Then** each thread shows its accurate state (`WAITING_DOCTOR` vs. `15:00` countdown vs. `WRAP_UP`), and clicking `"Issue E-Prescription"` opens the outside-chat issuance tool linked to that consultation.

#### `FR-47` Doctor Outside-Chat E-Prescription Management & Optional Signature `.webp` (`P0`)
* **Actors:** Doctor
* **Inputs & Validation:** Route `/doctor/workspace/prescriptions`; create (`FR-36`), view issued prescriptions & fulfillment status (`ISSUED_SIGNED`, `ACTIVE_PICKUP`, `CONSUMED_ONLINE`, `REDEEMED_OFFLINE`, `EXPIRED_7D`, `VOIDED`), void unfulfilled prescriptions (`FR-38`), and upload/replace optional handwritten signature image (`<= 2 MB` -> magic-byte checked, EXIF-stripped `.webp`, stored privately).
* **Acceptance Criteria:**
  * **Given** a doctor uploads a `.png` signature image in Doctor Workspace settings, **When** they issue a new E-Prescription, **Then** the `.webp` signature stamp renders alongside the cryptographic signature badge and STR/SIP snapshot.

#### `FR-48` Doctor Live Appointment Calendar & Incoming Request Queue (`P0`)
* **Actors:** Doctor
* **Inputs & Validation:** Route `/doctor/workspace/calendar` (day/week WIB grid showing 30-min slots `09:00–16:00`), incoming `PENDING_DOCTOR_CONFIRM` queue, and patient check-in/completion actions (`CHECKED_IN -> COMPLETED`).
* **Business Rules:** Doctors confirm or decline incoming requests (`FR-41`), view `AWAITING_PAYMENT_24H` countdowns, and view `CONFIRMED_PAID` visits with patient visit reason.
* **Acceptance Criteria:**
  * **Given** a doctor has 2 `PENDING_DOCTOR_CONFIRM` requests, **When** they confirm one and decline the other (both double-confirmed), **Then** the calendar immediately reflects `AWAITING_PAYMENT_24H` on the confirmed slot and frees the declined slot.

#### `FR-49` Doctor Break Toggle (`11:30–13:00`) & Manual Slot / Date Blocking (`P0`)
* **Actors:** Doctor
* **Inputs & Validation:** Global or per-date toggle for `11:30–13:00` break (`BLOCKED` default | `OPEN`); manual block/unblock for full dates or individual 30-minute slots (`slot_date`, optional `slot_start_at`, optional reason `<= 150` chars); **CRUD double-confirmation modal** on block/unblock.
* **Business Rules:** Doctors can manually close/block dates or slots **even when zero patient bookings exist**. Blocking a slot that already has an unpaid `PENDING_DOCTOR_CONFIRM` warns the doctor to decline it first; blocking cannot overwrite an already `CONFIRMED_PAID` appointment.
* **Acceptance Criteria:**
  * **Given** a doctor manually blocks next Friday `14:00` WIB when no bookings exist and confirms the modal, **When** any customer views next Friday's calendar, **Then** `14:00` WIB is unavailable and direct API booking returns `409`.

---

### M7. Support Tickets & Categorized Notifications (`FR-50`..`FR-55`)

#### `FR-50` Customer Support Ticket Creation (Including UU PDP Privacy/Data Rights) (`P0`)
* **Actors:** Customer/Patient, Doctor *(storefront mode)*
* **Inputs & Validation:** Category enum (`ORDER_DELIVERY`, `PAID_CHAT_APPOINTMENT_ISSUE`, `OBAT_KERAS_KYC`, `ACCOUNT_SECURITY`, `PRIVACY_DATA_RIGHTS_UUPDP`, `OTHER`), optional linked opaque reference ID (order/chat/appointment/prescription), subject (`5–120` chars), description (`20–2000` chars), optional `.webp` evidence attachments (`<= 3` images, `<= 5 MB` each -> magic-byte validated, EXIF-stripped); **CRUD double-confirmation modal** on Submit.
* **Business Rules:** Creates ticket in `OPEN` status with default priority (`NORMAL`; `PRIVACY_DATA_RIGHTS_UUPDP` auto-attaches a **`3 × 24 hours` SLA target** per UU PDP Pasal 40–41 and routes high-visibility alert to `ADMIN_MANAGER` / `DEVELOPER`).
* **Acceptance Criteria:**
  * **Given** a customer submits a `PRIVACY_DATA_RIGHTS_UUPDP` ticket and confirms the modal, **When** created, **Then** the ticket displays a `3 × 24h` SLA badge and notifies `ADMIN_MANAGER` immediately.

#### `FR-51` Support Ticket Tracking & Visual Status Progress Bar (`P0`)
* **Actors:** Customer/Patient, Doctor *(storefront mode)*
* **Inputs & Validation:** Route `/account/tickets` and `/account/tickets/:opaqueTicketId`; customer reply message (`1–1500` chars) + optional `.webp` attachment.
* **Business Rules:** Renders a clear visual **status progress bar** across `Open -> In Review -> Awaiting Customer -> Resolved -> Closed`. Posting a customer reply on `AWAITING_CUSTOMER` automatically transitions the ticket back to `IN_REVIEW` and notifies assigned staff. Non-owned opaque ticket IDs return uniform `404`.
* **Acceptance Criteria:**
  * **Given** a customer opens their ticket in `IN_REVIEW`, **When** rendered, **Then** the progress bar highlights step 2 (`In Review`) with timestamped updates and chronological thread replies.

#### `FR-52` Categorized Customer Notification Bell (`P0`)
* **Actors:** Customer/Patient
* **Inputs & Validation:** Bell popover + `/account/notifications` filtered by 6 categories: **`Orders`**, **`Appointments`**, **`Live Chat`**, **`Doctor Online`**, **`Tickets`**, **`Promos`**; `"Mark Read"` and `"Mark Category Read"`.
* **Business Rules:** Displays total unread badge count plus per-category unread counts; clicking an item marks it read and deep-links safely to the opaque target route.
* **Acceptance Criteria:**
  * **Given** a customer has unread notifications across `Orders` and `Doctor Online`, **When** they open the notification bell and click the `Doctor Online` tab, **Then** only doctor-online alerts appear and unread counts update immediately when read.

#### `FR-53` `"Doctor Online"` Opt-In Follow & Cooldown Alerting (`P1`)
* **Actors:** Customer/Patient, System
* **Inputs & Validation:** `"Notify When Online"` toggle button on any doctor's card/profile (especially when `Offline` or `"Busy"`).
* **Business Rules:** Stores user-to-doctor opt-in preference. When the doctor transitions to `ONLINE` or `LEMBUR` (respecting the 4-hour per-doctor cooldown in `FR-45`), fans out `Doctor Online` notifications to opted-in customers.
* **Acceptance Criteria:**
  * **Given** Customer A opts in to `"Notify When Online"` for a `"Busy"` doctor, **When** the doctor transitions to available outside the 4-hour cooldown, **Then** Customer A receives a `Doctor Online` bell alert linking to `/doctors/:opaqueDoctorId`.

#### `FR-54` Categorized Doctor Notification Bell (`P0`)
* **Actors:** Doctor
* **Inputs & Validation:** Bell popover + `/doctor/workspace/notifications` filtered by 3 categories: **`Live Chat`** (incoming paid chat, patient reply, patient closure confirmation), **`Appointments`** (new request, patient paid, unpaid cancel/expiry), and **`System`** (SIP `<= 90d` expiry warning, schedule reminders, account alerts).
* **Acceptance Criteria:**
  * **Given** a patient submits a new 30-minute appointment request, **When** the doctor opens their bell, **Then** an unread `Appointments` notification appears deep-linking to the calendar request.

#### `FR-55` Doctor Deactivation Protection for Paid Sessions (`P0`)
* **Actors:** System (triggered by `ADMIN_MANAGER` / `DEVELOPER` staff deactivation in `PRD-3.md`)
* **Inputs & Validation:** Doctor account status change `ACTIVE -> SUSPENDED`.
* **Business Rules:** Immediately blocks new live chats and future appointment bookings; auto-cancels **unpaid** appointment requests (`PENDING_DOCTOR_CONFIRM` / `AWAITING_PAYMENT_24H` -> `CANCELLED_SYSTEM`) with patient notifications; **preserves** any already-paid `WAITING_DOCTOR` / `ACTIVE` chats and `CONFIRMED_PAID` appointments and automatically opens an Admin Manager operational alert so no paid patient is silently orphaned.
* **Acceptance Criteria:**
  * **Given** a doctor with 1 unpaid request and 1 `CONFIRMED_PAID` appointment is suspended, **When** suspension commits, **Then** the unpaid request flips to `CANCELLED_SYSTEM` (patient notified) while the `CONFIRMED_PAID` appointment remains protected and raises an Admin Manager alert.

---

## 3. Module Group B Screen Inventory, Surface Mode & 6 UI States

*(Every screen below MUST enforce all **6 mandatory UI states**: `Populated`, fixed-height `Loading` skeletons preventing CLS, `Empty`, `Validation Error`, `API Error`, and `Permission Guard`.)*

| Route | Purpose | Surface Mode | Admin KPI Strip | Mandatory 6 UI States Highlights |
| :--- | :--- | :---: | :---: | :--- |
| `/consultations/new` | Paid specialist live chat checkout (general or discounted *Obat Keras*) | `Operate` | N/A | `"Busy"` `5/5` guard; Paid Finality double-confirm modal; coupon-blocked clarity; `Idempotency-Key` submit lock |
| `/account/chats`, `/account/chats/:opaqueSessionId` | Patient live chat list & real-time 15-min consultation room (`.webp` images, `Wrap-Up`, dual close) | `Operate` | N/A | Reconnecting banner; `15:00` countdown + `2-min` warning; double-confirm close modal; uniform `404` on non-owned ID |
| `/account/prescriptions/:opaquePrescriptionId/kyc` | Account-bound 16-digit KTP NIK re-entry + Face Confirmation liveness modal/page | `Operate` | N/A | UU PDP consent checkbox; camera-denied fail-closed guide; generic mismatch error (zero NIK digits leaked) |
| `/account/prescriptions/:opaquePrescriptionId/slip` | Path B Offline Clinic Pickup Slip (signed QR + opaque Ref ID + 7-day countdown) | `Operate` | N/A | QR skeleton; `EXPIRED_7D` / `REDEEMED_OFFLINE` terminal banners; `Cache-Control: no-store`; uniform `404` on non-owned ID |
| `/doctors/:opaqueDoctorId/book` | 30-min clinic appointment slot picker (`>= 2d` WIB advance, `09:00–16:00`) | `Operate` | N/A | Slot grid skeletons; `< 2d` disabled dates; `409` slot-taken refresh prompt; double-confirm request modal |
| `/account/appointments`, `/account/appointments/:opaqueAppointmentId` | Patient appointment list, 24h payment hold countdown & Paid Finality checkout | `Operate` | N/A | 24h countdown timer; unpaid-only cancel modal; zero cancel/refund UI on `CONFIRMED_PAID`; uniform `404` on non-owned ID |
| `/doctor/workspace` | Doctor Workspace overview, `N/5` active load meter, `Online`/`Lembur`/`Offline` toggles | `Operate` | N/A | Strict `DOCTOR` role guard; `"Busy"` indicator; double-confirm offline warning |
| `/doctor/workspace/chats` | Doctor 5-chat multi-pane inbox, `.webp` symptom viewer & dual-close controls | `Operate` | N/A | `WAITING_DOCTOR` highlight; live `15:00` timer; `"Issue E-Prescription"` outside-chat handoff |
| `/doctor/workspace/prescriptions` | Outside-chat multi-item E-Prescription issuance, voiding & `.webp` signature upload | `Operate` | N/A | Low-stock warning; double-confirm Issue/Void modals; `.webp` magic-byte validation error |
| `/doctor/workspace/calendar` | Doctor live 30-min appointment calendar, confirm/decline queue, break toggle & manual blocks | `Operate` | N/A | Calendar grid skeletons; double-confirm Confirm/Decline/Block modals; `CONFIRMED_PAID` block protection |
| `/account/tickets`, `/account/tickets/:opaqueTicketId` | Support ticket list, UU PDP Privacy/Data Rights creation & status progress bar | `Operate` | N/A | 5-step progress bar; `3 × 24h` UU PDP SLA badge; `.webp` attachment errors; uniform `404` on non-owned ID |
| `/account/notifications`, `/doctor/workspace/notifications` | Categorized Customer (6 tabs) & Doctor (3 tabs) notification centers | `Operate` | N/A | Category tab unread badges; `"All caught up"` empty state per category |