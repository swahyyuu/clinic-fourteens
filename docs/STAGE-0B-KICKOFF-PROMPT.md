You are executing **Clinic Fourteens — Iteration 1, `Wave 0B` (Monorepo Bootstrap, Postgres 16, Security Primitives & CI)** on a disposable branch `wave/0b-bootstrap` off `release/v1.0.0`.

Read and obey these canonical repository specifications before writing any code:
- `AGENTS.md` (evergreen rules & never-push exclusions)
- `.agents/rules/frontend-ui.md`, `.agents/rules/backend-db.md`, `.agents/rules/playwright-e2e.md`, `.agents/rules/devops-sre.md`
- `docs/PRD-1.md`, `docs/PRD-2.md`, `docs/PRD-3.md`
- `docs/DESIGN.md`
- `docs/Architecture.md`
- `docs/Database.md`
- `docs/stories.md`
- `docs/PLAN-1.md` (execute **Wave 0B** only — stop at the Wave 0B Verification Gate)

Hard Constraints:
1. **$0/month Tier 0 Target:** Next.js App Router (React 19, TypeScript, Tailwind CSS) + Fastify 5 + Zod + Drizzle ORM + PostgreSQL 16 + Mailpit in `devops/compose.local.yaml`, with same-origin `/api/*` proxy.
2. **Zero `"sandbox"` Copy:** Never render `"sandbox"`, `"mock"`, or `"fake"` anywhere in UI, badges, buttons, or API error strings.
3. **Never Commit/Push Restricted Files:** Ensure `.gitignore` and `.github/workflows/ci.yml` block `.worktrees/`, `.env`, `.env*` (including `.env.example`), `docs/THREAT_MODEL_APP.md`, `docs/THREAT_MODEL_DEVOPS.md`, `.agents/rules/`, `CHANGELOG.md`, `**/*.dev.*`, `**/tests/dev/`, `**/*.local.*`, keys, `secrets/`, `playwright-report/`, and `test-results/`.
4. **Detached Tests Only:** Place tests solely under `backend/tests/{unit,integration}/`, `frontend/tests/{unit,e2e,pages}/`, and `shared/tests/` (zero root `tests/`).
5. **Security & Audit Foundations:** Implement Argon2id (`argon2`), `AES-256-GCM` AEAD, keyed `HMAC-SHA256`, `Ed25519` E-Prescription signer, `sharp` `.webp` pipeline (no SVG/HTML, EXIF strip), `%PDF-` STR/SIP validator, `Idempotency-Key` middleware, SSRF outbound guard, log redaction, and `clinic_app` `SELECT, INSERT`-only DB privileges on all 7 Admin Manager audit tables + `developer_access_logs`.

Deliverables for `Wave 0B`:
- Monorepo scaffolding (`frontend/`, `backend/`, `shared/`, `devops/compose.local.yaml`, `docs/releases/test-reports/`)
- Drizzle schema, initial expand-and-contract migration, `clinic_app` `INSERT`-only audit grants, and idempotent `backend/src/db/seed.ts`
- Security/crypto/media primitives & `/healthz`, `/readyz`, `15s` `SIGTERM` drain
- Working `.github/workflows/ci.yml` (ESLint, dual `tsc --noEmit`, `gitleaks`, OpSec exclusion check, no-`"sandbox"` grep, Vitest unit tests)

Finish by running the full `Wave 0B` Verification Gate and reporting results before asking to proceed to `Wave 0C`.