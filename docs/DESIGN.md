# `docs/DESIGN.md` — Clinic Fourteens Visual System, Tokens & UI Contract

* **App Category:** Healthcare / Telemedicine & Regulated E-Commerce (Online Pharmacy + Clinical Appointment Booking)
* **Status:** Locked V1.0 Design Baseline
* **Version:** `1.0.0`
* **Theme Polarity:** Light Mode Only (`2A`) — Airy Clinical Storefront (`Persuade`) + Calm Balanced Ops (`Operate`)
* **Precedence Rule:** `docs/PRD-1..3.md` functional/security rules **always override** `docs/DESIGN.md` and `docs/references/` mockups whenever a conflict exists.
* **Strict Brand & Copy Rule:** Zero `"sandbox"`, `"mock"`, or `"fake"` labels anywhere in UI, badges, tooltips, or copy. Zero raw Unicode emojis in UI (crisp monochrome **Lucide** icons only).

---

## 1. Visual Direction & Brand Color System

Clinic Fourteens combines four calm pastel brand surfaces with deep clinical slate/navy inks to maintain an approachable healthcare aesthetic while guaranteeing **WCAG 2.1 AA contrast (`0` critical / `0` serious `axe-core` violations)**.

### 1.1 Core Brand Palette & Accessible Ink Pairings

| Token | Hex / Value | Role & Surface Usage | Paired Foreground Ink | Contrast Ratio |
| :--- | :--- | :--- | :--- | :---: |
| `--cf-sky` | `#C6E7FF` | Primary action buttons (*Add to Cart*, *Save*, *Confirm*), active nav pills, focus rings | `--cf-navy` (`#0F2942`) | `> 10.5:1` |
| `--cf-sky-hover` | `#AEDBFF` | Hover state for primary sky buttons & active chips | `--cf-navy` (`#0F2942`) | `> 9.4:1` |
| `--cf-cyan` | `#D4F6FF` | Airy app canvas background tint (`#D4F6FF` -> `#FBFBFB` soft vertical wash) | `--cf-ink` (`#0F172A`) | `> 15.0:1` |
| `--cf-surface` | `#FBFBFB` | Primary elevated card, modal, sheet, sidebar & input surface | `--cf-ink` (`#0F172A`) / `--cf-muted` (`#475569`) | `> 15.5:1` / `> 6.5:1` |
| `--cf-apricot` | `#FFDDAE` | Specialist *Consult Doctor* CTA, Paid Finality notice bar, *Lembur* badge, `<=90d` expiry warning | `--cf-umber` (`#5C2D00`) | `> 8.2:1` |
| `--cf-apricot-hover` | `#FFCE8F` | Hover state for apricot CTAs & highlights | `--cf-umber` (`#5C2D00`) | `> 7.5:1` |

### 1.2 Semantic & Regulatory (*Golongan Obat*) Tokens

| Token | Hex / Value | Usage |
| :--- | :--- | :--- |
| `--cf-border` | `rgba(15, 41, 66, 0.08)` | Hairline `1px` glass-edge card & table borders |
| `--cf-border-strong` | `rgba(15, 41, 66, 0.16)` | Input borders, hover card borders, dividers |
| `--cf-ink` | `#0F172A` | Primary headings, prices, body copy |
| `--cf-muted` | `#475569` | Secondary labels, timestamps, metadata |
| `--cf-obat-bebas` | `#16A34A` *(bg `#DCFCE7`, text `#14532D`)* | **Green dot** — *Obat Bebas* (OTC) |
| `--cf-obat-terbatas` | `#2563EB` *(bg `#DBEAFE`, text `#1E3A8A`)* | **Blue dot** — *Obat Bebas Terbatas* (OTC with dosage/warning box) |
| `--cf-obat-keras` | `#DC2626` *(bg `#FEE2E2`, text `#7F1D1D`)* | **Red dot with `"K"`** — *Obat Keras* (Prescription required) |
| `--cf-danger` | `#DC2626` *(hover `#B91C1C`, text `#FFFFFF`)* | Destructive CRUD confirm buttons (Delete, Void, Revoke, Suspend) |
| `--cf-success` | `#15803D` *(bg `#DCFCE7`)* | Verified BPOM, Verified SIP, Paid, Completed, Connected Wallet |

---

## 2. Typography System

* **Display & Headings:** **`Plus Jakarta Sans`** (`600`, `700`) — geometric warmth for hero headlines, section titles, card titles, and modal headers.
* **UI Body, Forms & Tables:** **`Inter`** (`400`, `500`, `600`) — high legibility for clinical descriptions, filter controls, chat messages, and admin tables.
* **Technical, Regulatory & Numeric Data:** **`Geist Mono`** (`400`, `500`, `600`) with `font-variant-numeric: tabular-nums` — mandatory for IDR currency (`Rp 48.250.000`), 15-char BPOM NIE (`DBL2514000110A1`), CPOB (`CPOB-ID-2025-0414`), Batch/Lot (`LOT-202604-0012`), 16-digit STR, SIP, opaque Ref IDs, and live countdown timers (`15:00`, `24h`, `15m`).

| Role | Font Family | Size / Line-Height | Weight | Tracking |
| :--- | :--- | :--- | :---: | :--- |
| Hero Display (`H1`) | `Plus Jakarta Sans` | `clamp(2rem, 3.5vw, 3rem)` / `1.15` | `700` | `-0.025em` |
| Page Title (`H2`) | `Plus Jakarta Sans` | `1.75rem` (`28px`) / `1.25` | `700` | `-0.02em` |
| Section / Card Title (`H3`) | `Plus Jakarta Sans` | `1.125rem` (`18px`) / `1.35` | `600` | `-0.01em` |
| Body Default | `Inter` | `0.9375rem` (`15px`) / `1.6` | `400` | `0` |
| UI Label / Table Cell | `Inter` | `0.875rem` (`14px`) / `1.45` | `500` | `0` |
| Caption / Badge / Tooltip | `Inter` | `0.75rem` (`12px`) / `1.4` | `500` | `0.01em` |
| KPI Value / IDR Price / NIE | `Geist Mono` | `1.5rem` (KPI) / `1rem` (Price) / `0.8125rem` (NIE) | `600` | `0` (`tabular-nums`) |

---

## 3. Canonical CSS Custom Properties (`:root`)

```css
:root {
  /* Brand & Surfaces */
  --cf-sky: #C6E7FF;
  --cf-sky-hover: #AEDBFF;
  --cf-cyan: #D4F6FF;
  --cf-surface: #FBFBFB;
  --cf-apricot: #FFDDAE;
  --cf-apricot-hover: #FFCE8F;

  /* Inks & Borders */
  --cf-ink: #0F172A;
  --cf-navy: #0F2942;
  --cf-muted: #475569;
  --cf-umber: #5C2D00;
  --cf-border: rgba(15, 41, 66, 0.08);
  --cf-border-strong: rgba(15, 41, 66, 0.16);

  /* Radii & Elevation */
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 16px;
  --radius-pill: 9999px;
  --shadow-card: 0 4px 20px rgba(15, 41, 66, 0.05);
  --shadow-nav: 0 8px 30px rgba(15, 41, 66, 0.08);
  --shadow-modal: 0 20px 50px rgba(15, 41, 66, 0.14);

  /* Motion Durations & Easing */
  --dur-micro: 120ms;
  --dur-base: 200ms;
  --dur-panel: 280ms;
  --ease-clinical: cubic-bezier(0.22, 1, 0.36, 1);
}
```

---

## 4. Layout Shells & Navigation Architecture

### 4.1 Storefront & Public Shell (`Persuade` / Customer `Operate`)
* **Canvas:** Soft vertical wash from `#D4F6FF` at the top to `#FBFBFB` below the fold, keeping all content cards on `#FBFBFB` with `16px` radius, `1px solid var(--cf-border)`, and subtle `--shadow-card`.
* **Sticky Centered Rounded-Pill Navbar (`3A`):**
  * Floats centered at the top (`max-width: 1200px`, `top: 16px`, `border-radius: 9999px`, `background: rgba(251, 251, 251, 0.86)`, `backdrop-filter: blur(14px)`, `1px solid var(--cf-border)`).
  * Settles smoothly with `--shadow-nav` after scrolling `> 16px`.
  * **Left:** Clinic Fourteens emblem + wordmark. **Center:** `Catalog`, `Doctors`, `Appointments`, `Health Guide` (SEO Articles & FAQ). **Right:** Compact search trigger, Wishlist, Categorized Notification Bell, Cart badge, and Account menu (displaying the **`"Doctor"`** badge + quick switch to **Doctor Workspace** when authenticated as a Doctor). **Zero links to `[ADMIN_ROUTE_PREFIX]`.**
  * Mobile (`390x844`): Collapses cleanly into a rounded pill bar with logo, cart/bell icons, and accessible slide-down drawer (`0` horizontal overflow).
* **Floating Back-to-Top Button (`4B`):**
  * Appears smoothly in the bottom-right corner (`bottom: 24px`, `right: 24px`) once vertical scroll exceeds **`400px`**.
  * Styled as a `#FBFBFB` / `#C6E7FF` rounded pill with upward Lucide arrow (`aria-label="Back to top"`), smooth-scrolling to `top: 0`.
* **Multi-Column Footer With Big Logo & Caption:**
  * Full-width `#FBFBFB` surface separated by a `1px` top hairline.
  * **Left Column (4–5 cols on desktop):** Prominent Clinic Fourteens logo lockup + brand caption explaining BPOM-verified pharmacy care, licensed specialist consultations, and UU PDP-aligned privacy commitment.
  * **Right Columns (3–4 structured link columns):** *Pharmacy & Care* (Catalog, Obat Keras Guide, Specialist Directory, Clinic Appointments), *Resources* (SEO Health Articles, Usage Guide, FAQ), *Account & Support* (Orders, E-Prescriptions, Support Tickets), and *Trust & Legal* (BPOM/CPOB Standards, Privacy Policy / UU PDP Rights, Paid Finality Policy).
* **Split-Screen Auth Pages (`3A`):**
  * `/login`, `/register`, `/verify-email`, `/forgot-password` render a 2-column desktop split: left panel showcases a calm `#D4F6FF`/`#C6E7FF` Clinic Fourteens trust canvas (BPOM Verified, STR/SIP Licensed Specialists, UU PDP Privacy), right panel houses the `#FBFBFB` email OTP / optional 6-digit PIN form. Collapses cleanly to a single column on mobile.

### 4.2 Store Dashboard Shell (`Operate` — `[ADMIN_ROUTE_PREFIX]/*`)
* **Single Portal for 3 Nested Roles:** `BASIC_ADMIN`, `ADMIN_MANAGER`, and `DEVELOPER` share the exact same shell and routes (zero standalone Developer portal page).
* **Categorized Collapsible Accordion Sidebar (`PRD-3.md` `FR-56`):**
  * Soft `#C6E7FF` / `#D4F6FF` tinted left rail (`260px` desktop, collapsible drawer on mobile) housing the Clinic Fourteens logo card at top, **7 collapsible accordion groups** (filtered dynamically by role), and staff profile/logout card at bottom.
  * Active route's parent accordion auto-expands; collapsed groups display a subtle `#FFDDAE` or red alert dot when operational queues need attention (`<=90d` batch expiry, pending `2B` articles, open UU PDP `3 × 24h` tickets).
* **Top Header Bar:** Role-aware greeting (including first-time login greeting banner on Overview), global operational search input, **Categorized Admin Notification Bells**, and staff avatar menu.
* **Adaptive 3–4 Card Top KPI Strip With `(i)` Tooltips (Every Admin Page):**
  * Hairline-bordered `#FBFBFB` cards (`grid-cols-1 sm:grid-cols-2 xl:grid-cols-4`), `Geist Mono` `tabular-nums` values, concise trend/status micro-copy, optional click-to-filter, and a keyboard- & hover-accessible **`(i)` tooltip** explaining the metric in plain language.
* **Admin Data Tables (`6A`):**
  * Clean `#FBFBFB` cards with subtle hairline row dividers, **strictly static rows (zero row-stagger animations)**, compact **3-dot (`...`) / filter-popover controls** when tables have multi-variable filters, and `.csv` / printable `.html`/`.pdf` report export buttons strictly for `ADMIN_MANAGER` / `DEVELOPER` (zero PII or chat transcript exports).

---

## 5. Motion & Interaction Contract (`4B` + `5B`: `motion` + CSS)

* **Library:** Open-source **`motion`** (`$0/mo`, `motiondivision/ai-kit`) paired with native CSS transitions.
* **Smooth Scrolling:** `html { scroll-behavior: smooth; }` globally (auto-disabled under `prefers-reduced-motion: reduce`).
* **Smooth Product & Section Appearing:** Product catalog cards, featured landing sections, and doctor directory cards animate in smoothly using `IntersectionObserver` + `motion` (`opacity: 0 -> 1`, `translateY(12px -> 0)`, `--dur-base: 200ms`, `--ease-clinical`, subtle `35ms` stagger capped at 6 visible cards so grids never feel sluggish).
* **Interactive Choreography:**
  * Floating navbar shadow/elevation settle (`--dur-base`).
  * Accordion sidebar expand/collapse (`--dur-panel: 280ms`).
  * Floating Back-to-Top pill entrance/exit (`--dur-base`).
  * CRUD Double-Confirmation modal scale/fade (`opacity` + `scale(0.97 -> 1)`, `--dur-base`).
* **Three Hard Performance & Accessibility Guardrails:**
  1. Animate **`transform` and `opacity` ONLY** (never animate `width`, `height`, `top`, `left`, or `box-shadow` directly on scroll).
  2. Full **`prefers-reduced-motion: reduce`** compliance (disables smooth scroll, staggers, and translate distances immediately).
  3. **High-frequency admin data tables remain strictly static** for fast operational scanning.

---

## 6. Core Component Contracts

### 6.1 Mandatory CRUD Double-Confirmation Modal (`6A`)
Every Create, Update, Delete, Void, Revoke, Suspend, Checkout Payment, Chat Close, and PII Request action passes through a reusable accessible dialog (`role="dialog"`, `aria-modal="true"`, focus trap, `Esc` to cancel):
1. **Routine Create / Update:** Neutral `#C6E7FF` confirm button (`#0F2942` text) + concise summary of changed fields.
2. **Paid Finality & Clinical Actions (Checkout, Live Chat, Appointments, E-Prescription Issue, PII Request):** Prominent `#FFDDAE` caution banner (`#5C2D00` text) explicitly stating Paid Finality (*"Once payment is completed, transactions cannot be cancelled or refunded in Clinic Fourteens"*) or immutable audit logging.
3. **Destructive Actions (Delete, Void Slip, Revoke Device, Suspend Staff):** Clear `#DC2626` confirm button (`#FFFFFF` text) + explicit impact summary.
* All variants show a disabled spinner state during submission to prevent duplicate clicks.

### 6.2 *Golongan Obat* Regulatory Badges (Color-Independent)
* **Obat Bebas:** Green circle dot + `"Obat Bebas"` text pill.
* **Obat Bebas Terbatas:** Blue circle dot + `"Obat Bebas Terbatas"` text pill + prominent Blue/Apricot dosage & warning callout on product detail.
* **Obat Keras:** Red circle dot containing bold `"K"` + `"Obat Keras"` text pill; public Add-to-Cart disabled; `#FFDDAE` `"Consult Doctor"` primary CTA.

### 6.3 Provider Logo Asset Slots (`FR-07`)
* Dedicated static paths for `OVO`, `GoPay`, `DANA`, `QRIS`, `BCA`, `Mandiri`, `BNI`, `BRI`, `Visa/Mastercard`, and courier tiers.
* Renders crisp vector/text fallback pills with fixed `width`/`height` (zero CLS) until custom logo files are dropped into the static slots.

### 6.4 Non-Downloadable `.pdf` STR/SIP New-Tab Viewer (`FR-06`)
* Dedicated clean canvas page (`/doctors/:opaqueDoctorId/credentials/:type`) rendering via **PDF.js `<canvas>`** on `#FBFBFB` with zero download/print/export toolbar buttons, repeating diagonal watermark (`"Clinic Fourteens — Verification Preview Only — <WIB timestamp>"`), `user-select: none`, and `@media print { display: none !important; }`.

### 6.5 Mandatory 6 UI States (Every Screen)
Every route across `PRD-1.md`, `PRD-2.md`, and `PRD-3.md` must implement:
1. **`Populated`:** Real data formatted with `tabular-nums`, proper IDR `Rp` grouping, and WIB timestamps.
2. **`Loading`:** Fixed-height shimmer skeletons matching final card/table/chart geometry (`CLS < 0.05`).
3. **`Empty`:** Calm Lucide icon, plain-language explanation, and a single clear recovery/creation CTA.
4. **`Validation Error`:** Inline field-level messages tied via `aria-describedby` (never silent failures).
5. **`API Error`:** Sanitized generic error banner with `"Try Again"` button (zero stack traces or SQL leaks).
6. **`Permission Guard`:** Zero-flash auth/role guard (storefront redirects to login; `[ADMIN_ROUTE_PREFIX]` probes return uniform `404 Not Found` stealth parity).

---

## 7. `docs/references/` Anchor-Page Plan & Precedence Overrides (`1A`)

* **Auto-Discovered `docs/references/` Folder (3 Finalized Anchors Before Stage 0C):**
  1. `docs/references/01-landing.png` *(to finalize before Stage 0C: centered rounded-pill navbar + airy clinical hero + specialist carousel + big-logo multi-column footer)*
  2. `docs/references/02-catalog.png` *(adapted from `catalog product reference.jpeg`)*
  3. `docs/references/03-admin-dashboard.png` *(adapted from `admin dashboard reference.jpeg`)*
* **Raw External Inspiration (Keep Strictly Outside `docs/references/`):** `landing-page-reference.jpg`, `landing-page-reference-2.jpg`, and `catalog-product-reference.jpg` inform layout proportions only; their colors, copy, and off-scope widgets are banned.
* **Explicit `PRD*.md` Precedence Overrides Over Branded Mockups:**
  1. **Admin Sidebar:** Replace flat sidebar in `admin dashboard reference.jpeg` with `PRD-3.md` **7-category collapsible accordion navigation** (including *Pickup Slips Counter* & *SEO Health Articles*) + role-scoped categorized notification bells.
  2. **Storefront Header:** Replace full-width top bar in `catalog product reference.jpeg` with the **sticky centered rounded-pill navbar**.
  3. **Product Detail Icons:** Replace raw symptom emojis in `specific product reference.jpeg` with crisp monochrome **Lucide** medical icons.
  4. **Live Chat Room:** Remove the embedded E-Prescription QR card from inside the chat stream in `live chat page reference.jpeg` (issued outside chat in Doctor Workspace, fulfilled via `/account/prescriptions`); replace `"Book 15-min Appointment"` with a standalone link to **30-minute Clinic Appointments**; add the **15:00 countdown + `Wrap-Up` header indicator**.
  5. **Customer Account Sidebar:** Add `Orders`, `Prescriptions`, and `Wishlist` links to `profile settings reference.jpeg`.

---

## 8. Anti-Slop Bans & Visual QA Checklist

* **Zero Neon / Cyberpunk Gradients:** Strictly `#C6E7FF`, `#D4F6FF`, `#FBFBFB`, `#FFDDAE` + clinical slate inks.
* **Zero Raw Emojis in UI:** Lucide monochrome icons only.
* **Zero `"sandbox"` / `"mock"` Copy:** Enforced across all UI components and automated CI checks.
* **Zero Horizontal Overflow on Mobile:** Verified at `390x844` and `1440x900` via Playwright.
* **Zero Contrast Failures:** Verified with `axe-core` (`0` critical / `0` serious violations).