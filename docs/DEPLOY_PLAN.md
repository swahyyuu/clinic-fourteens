# `docs/DEPLOY_PLAN.md` — Clinic Fourteens Deployment, DevOps & Launch Runbook

* **Status:** Living Ops Document (Stages 3–4) | **Version:** `1.0.0`
* **Deployment Tier & Budget:** **Tier 0 (`$0/month` 100% Free-Cost)** — Local Docker Compose parity + no-card cloud free tiers
* **Linked Specs:** [`docs/Architecture.md`](./Architecture.md), [`docs/Database.md`](./Database.md), [`docs/PLAN-1.md`](./PLAN-1.md), [`docs/PLAN-3.md`](./PLAN-3.md)

## 1. Tier 0 (`$0/month`) Infrastructure & Service Mapping

| Component | Local Parity (`devops/compose.local.yaml`) | Cloud Free-Tier Production (`$0/mo`, No Card) | Upgrade Trigger (V2) |
| :--- | :--- | :--- | :--- |
| **Web / SSR (`frontend/`)** | Next.js container (Node 20 Alpine) | Vercel Hobby / Render or Koyeb Free | Exceeds free bandwidth/cold-start SLA |
| **API (`backend/`)** | Fastify 5 container (Node 20 Alpine) | Render / Koyeb Free (same-origin `/api/*` proxy) | High SSE concurrency or zero-cold-start need |
| **ACID Database** | PostgreSQL 16 container | **Supabase Free** (500 MB) *or* **Neon Free** (0.5 GB) | DB size > 400 MB |
| **Private Media** | Local Docker volume (outside webroot) | **Supabase Private Storage** (1 GB free) | Media > 800 MB |
| **Email OTP** | **Mailpit** local SMTP capture | **Brevo Free** (300/day) *or* **Resend Free** (3,000/mo) | > 250 emails/day |
| **Product Analytics** | Disabled / local console stub | **PostHog Free** (1M events/mo, PII-scrubbed) | > 800k events/mo |
| **CI/CD & Sweeps** | Local scripts | **GitHub Actions Free** + hybrid lazy-on-read DB sweeps | Dedicated Redis/BullMQ worker |

## 2. Hardened CI/CD Pipeline (`.github/workflows/ci.yml`)

Active from **`Wave 0B`** through every wave and release candidate:

1. **Static & OpSec Gates:** ESLint, dual `tsc --noEmit` (`shared`, `backend`, `frontend`), `gitleaks` secret scan, OpSec never-push check (blocks `.worktrees/`, `.env*`, `docs/THREAT_MODEL_*.md`, `.agents/rules/`, `CHANGELOG.md`, `*.dev.*`, `*.local.*`, keys, `secrets/`, `playwright-report/`, `test-results/`), zero-`"sandbox"` grep across UI/API, and `[ADMIN_ROUTE_PREFIX]` public-bundle isolation check.
2. **Automated Tests:** Vitest unit & real-PostgreSQL 16 integration concurrency tests (`backend/tests/`, `shared/tests/`, `frontend/tests/unit/`) + Playwright E2E POM suite (`J1`..`J14`) with `axe-core` across `1440x900` and `390x844`.
3. **Immutable Build & Release Reports:** Multi-stage Docker builds (`Dockerfile.frontend`, `Dockerfile.backend`); test summaries emitted strictly to `docs/releases/test-reports/vX.Y.Z-TEST-REPORT.md`.

## 3. Pre-Master Option-A Sequential Double-Field Security Gate (`final-security-gate`)

Executed once per release branch (`release/v1.0.0*`) before merging to `master`:

1. **Field 1 — Application Security (`docs/THREAT_MODEL_APP.md` — local-only, never pushed):** Audit BOPLA, 4-layer non-guessable URLs, `Argon2id`/`AES-256-GCM`/`Ed25519`/`HMAC-SHA256`, `.webp` & `%PDF-` pipelines, `SELECT ... FOR UPDATE` locks, Paid Finality, and privacy walls. **Fix Critical/High/exploitable Medium findings FIRST.**
2. **Field 2 — DevOps & Runtime Security (`docs/THREAT_MODEL_DEVOPS.md` — local-only, never pushed):** Audit CI secrets, container non-root users, CSP/HSTS/CORS/`no-referrer`/`no-store` headers, DB `clinic_app` `INSERT`-only audit privileges, and backup encryption. **Fix findings -> record `SECURITY GATE PASSED`.**

## 4. Database Migrations & `< 2 Minute` Rollback Runbook

* **Expand-and-Contract Only:** Add nullable columns/tables first -> deploy dual-read/write code -> backfill -> remove legacy fields only in a subsequent release. Never run destructive down-migrations during an incident.
* **Rollback Procedure (`< 2 minutes`):**
  1. Re-point hosting/router to the previous immutable release build/container image tag.
  2. Verify `GET /healthz` and `GET /readyz` return `200 OK` (and `15s` graceful `SIGTERM` drain completed on old instance).
  3. Run smoke check on `/`, `/pharmacy`, `/doctors`, and `[ADMIN_ROUTE_PREFIX]` stealth `404`.
  4. Document rollback timestamp, trigger reason, and image tag in the release incident log.

## 5. Encrypted Backups & Restore Drill (`$0/mo`)

* **Schedule:** Periodic automated `pg_dump --format=custom` piped through `age` or GPG AES-256 encryption before uploading off-host to a private `$0/mo` destination (never committed to Git).
* **Restore Drill (Required Before Stage 4 Launch):** Decrypt latest archive -> restore into a clean local PostgreSQL 16 container -> verify table row counts, `clinic_app` `INSERT`-only privileges on the 7+1 audit tables, and `/readyz`.

## 6. UU PDP Pasal 46 Breach Notification Checklist (`3 × 24 Hours`)

If a security incident potentially exposes customer/patient personal or specific data (KTP NIK, face confirmation, health chat transcripts, E-Prescriptions):

1. **Detect & Contain (0–2h):** Revoke affected sessions/keys (`AEAD_MASTER_KEY_V1` / `SESSION_SECRET`), rotate compromised tokens, isolate affected endpoint, and open a record in `[ADMIN_ROUTE_PREFIX]/audit/developer-access` / Breach Incidents panel (`sla_due_at = detected_at + 72h`).
2. **Draft Mandatory 3-Element Notice:**
   * **What data was exposed** (categories and approximate count — zero raw PII pasted into notice).
   * **When & how it occurred** (WIB timeline and root cause).
   * **Remediation & protective steps** (containment actions taken + user steps such as password/PIN reset).
3. **Notify Within `3 × 24 Hours`:** Deliver written notification to affected users and Indonesia's PDP supervisory authority in coordination with legal counsel.

## 7. Stage 4 Production Launch Checklist

- [ ] Option-A Security Gate shows `SECURITY GATE PASSED`.
- [ ] `docs/releases/test-reports/v1.0.0-TEST-REPORT.md` passes (`0` critical/serious `axe-core`, `0` skipped critical tests).
- [ ] All server-only env vars populated in cloud host (exact names per `docs/Architecture.md` §9; zero `.env*` files in Git).
- [ ] `ADMIN_ROUTE_PREFIX` set to a non-dictionary random path and excluded from `NEXT_PUBLIC_*`, `robots.txt`, and `sitemap.xml`.
- [ ] Encrypted DB backup restore drill verified.
- [ ] Post-deploy smoke test green (`/healthz`, `/readyz`, SSR SEO, OTC catalog, auth OTP, stealth `404`).