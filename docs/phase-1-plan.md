# PLAYSPACE — Phase 1 Master Plan (`Foundation and Core Backend`)

> **Phase:** Phase 1 — Foundation and Core Backend (`REMEDIATED — PENDING RE-REVIEW`)
> **Workspace:** `D:\PLAYSPACE`
> **Prerequisites:** Phase 0 (`PASSED`, commit `21a1161`).
> **Scope Boundary:** Phase 1 establishes the database schema/migrations/RLS, core backend authentication/authorization/infrastructure, Flutter user app foundation, React admin portal foundation, CI/CD quality gates, and verification. Domain feature implementations for social/DMs (Phase 2), rooms/voice (Phase 3), Flame mini-games (Phase 4), and admin moderation portals (Phase 5) belong to their respective phases.

---

## 1. Dependency-Ordered Task Sequence

| Task | Title | Dependencies | Target Areas |
| :---: | :--- | :--- | :--- |
| **1.1** | NestJS Core Foundation & Startup Env Validation | Phase 0 | `backend/` core, Zod env validation, `configureApp`, correlation ID, envelopes, health liveness, unit & E2E tests |
| **1.2** | Database Migrations, Triggers, RLS, Grants & Role Seeds | Task 1.1 | `database/migrations/` (all 22 entities + Phase 1 auth/revocation/settings extensions), triggers, RLS, `audit_logs` grants, PostgreSQL schema/RLS verification |
| **1.3** | Backend PostgreSQL Pool, Supabase Auth, Guards & Session Lifecycle | Tasks 1.1, 1.2 | `backend/src/database/`, `modules/auth/`, `modules/users/`, `JwtAuthGuard` (JWKS), `AccountStatusGuard`, `RolesGuard`, `aal2`/step-up, `/auth/sync`, `/auth/logout`, `/auth/logout-all` 4-stage revocation + recovery worker, `/users/me`, unit & E2E tests |
| **1.4** | Backend Core Real-Time, Rate Limiting, LiveKit Config & Logging Infrastructure | Tasks 1.1, 1.3 | Authenticated Socket.IO gateway foundation, per-IP/user rate limiting, structured JSON logging with secret redaction, LiveKit configuration & health readiness module foundation |
| **1.5** | Admin Control Center Foundation (`apps/admin_web/`) | Task 1.3 | React + TypeScript + Vite (`strict`, `noUncheckedIndexedAccess`), Tailwind + shadcn/ui, TanStack Query, `.env.example`, Supabase Auth + MFA/role-aware shell, Vitest + React Testing Library suite |
| **1.6** | Flutter User App Foundation (`apps/user_app/`) | Tasks 1.3, 1.4 | Flutter + Dart + Riverpod + Flame baseline widget/shell, `--dart-define` non-secret config template, `flutter_secure_storage`, Supabase Auth + `/auth/sync` + Dio/HTTP + Socket.IO client foundation, `flutter analyze` + unit/widget tests |
| **1.7** | CI/CD Quality Gates, Documentation Reconciliation & Phase 1 Verification | Tasks 1.1–1.6 | `.github/workflows/` CI checks, `README.md` status sync, full phase-wide test/build/audit verification, `docs/phase-reports/phase-1/phase-1-completion-report.md` |

---

## 2. Detailed Acceptance Criteria & Technical Decisions

### Task 1.1 — NestJS Core Foundation & Startup Env Validation
- **Status**: `IMPLEMENTED & REMEDIATED` (awaiting formal review at Phase 1 gate).
- **Acceptance Criteria**: Strict TS config, Zod startup validation rejecting missing secrets & malformed/wildcard CORS & non-HTTPS/WSS in production, shared `configureApp` (Helmet, `/api/v1`, strict `ValidationPipe`, allowlisted CORS, non-production Swagger), safe `x-correlation-id`, `{ success, data/error, meta }` envelopes with empty `204`, liveness `/api/v1/health`, `npm audit --omit=dev` clean, unit + E2E passing.

### Task 1.2 — Database Migrations, Triggers, RLS, Grants & Role Seeds
- **Acceptance Criteria**:
  - Ordered, forward-only SQL migrations in `database/migrations/` covering all **22 entities** in [schema-design.md](file:///D:/PLAYSPACE/database/documentation/schema-design.md) plus Phase 1 security/operational support documented as `[Open Technical Detail]` in Phase 0:
    - Canonical `users` revocation columns (`tokens_valid_after`, `revocation_in_progress`, `revocation_operation_id`, `revocation_stage`, `worker_id`, `lease_fencing_token`, `lease_expires_at`, `revocation_started_at`, `revocation_attempts`, `last_error`, `last_attempt_at`, `livekit_eviction_status`) so `users` acts as the single canonical per-user lock row for `FOR SHARE`/`FOR UPDATE` (eliminating split-row lock races per [authentication-authorization-boundaries.md](file:///D:/PLAYSPACE/docs/architecture/authentication-authorization-boundaries.md#L120)).
    - `auth_session_bindings` table for durable cooperative `clientSessionId` bindings and revocation tombstones (`(user_id, client_session_id)` unique, status, `bound_at`, `revoked_at`, `expires_at`).
    - Composite `(created_at DESC, id DESC)` indexes on `messages` (`idx_messages_room_created`) and `direct_messages` (`idx_dm_conv_created`) for deterministic tie-breaking pagination per [api-realtime-contracts.md](file:///D:/PLAYSPACE/docs/architecture/api-realtime-contracts.md#L88).
    - Partial unique index on `game_sessions(room_id) WHERE status = 'in_progress'` enforcing at most one active game session per room at the PostgreSQL level, plus `game_session_participants` and `api_idempotency_keys` / `platform_settings` so Phase 1–4 foundations require no destructive schema rewrites.
  - Seed all 7 roles (`player`, `moderator`, `user_admin`, `game_admin`, `technical_admin`, `analyst`, `super_admin`).
  - Deferred `CONSTRAINT TRIGGER`s for host integrity (`rooms` ↔ `room_members`) and 2-participant DM invariant (`dm_conversations` ↔ `dm_conversation_participants`), plus `BEFORE INSERT OR UPDATE` triggers (`direct_messages`, `dm_message_deletions`, `dm_conversations` pair immutability, `moderation_reports` target integrity, `audit_logs` append-only).
  - RLS enabled across all application tables; zero `anon`/`authenticated` privileges on `audit_logs`, `suspicious_activity_flags`, `direct_messages`, `auth_session_bindings`, and `api_idempotency_keys`; `UPDATE`/`DELETE` revoked on `audit_logs` (with dedicated restricted backend app role pattern documented cleanly for Supabase vs. local PG).
  - Automated migration, constraint, trigger, concurrency, and RLS verification tests executed cleanly.

### Task 1.3 — Backend PostgreSQL Pool, Supabase Auth, Guards & Session Lifecycle
- **Acceptance Criteria**:
  - Direct PostgreSQL pool (`pg`) + clean transaction helper (`withTransaction`, `pg_advisory_xact_lock`, canonical user `FOR SHARE` / `FOR UPDATE` locking) + optional Supabase Admin/Auth client integration (JWKS verification via `jose` with bounded caching + unknown-`kid` coalesced refresh, strict algorithm allowlist `['RS256', 'ES256']`, `iss`, `aud`, `exp`, `nbf`, numeric `iat` validation, and `iat <= tokens_valid_after_epoch` inclusive rejection).
  - Mandatory guard pipeline: `JwtAuthGuard` → `AccountStatusGuard` (fail-closed `503` on DB error, checks `status === 'active'`, `deleted_at IS NULL`) → `RolesGuard` (DB-backed `user_roles`, optional `@RequireAal2()` and `@RequireFreshAuth()` metadata enforcement).
  - Endpoints:
    - `POST /api/v1/auth/sync` (JWT + server-side `email_confirmed_at` verification -> `403 EMAIL_NOT_VERIFIED` if unconfirmed; idempotent creation of `users`, `user_preferences`, and `player` role; optional durable `clientSessionId` binding when JWT lacks `session_id`; blocks suspended/banned/deleted existing users).
    - `POST /api/v1/auth/logout` (validates pre-established session binding or `session_id`; closes only matching WS session sockets and tombstones binding; `403 INVALID_SESSION_BINDING` otherwise).
    - `POST /api/v1/auth/logout-all` (acquires `FOR UPDATE` on canonical `users` row, runs 4-stage revocation sequence `pending_ws` → `pending_supabase` → `supabase_revoked` → `completed`, with leased background recovery worker + `lease_fencing_token`).
    - `GET /api/v1/users/me` (strictly read-only, runs full guard pipeline, never creates profiles).
    - `PATCH /api/v1/users/me` & `GET/PATCH /api/v1/users/me/preferences` (core user profile/preferences foundation with strict DTO validation & `FOR SHARE` user lock on mutations).
  - Real integration/unit/E2E tests verifying valid/invalid/expired/wrong-`iss`/wrong-`aud`/missing-`iat`/`none`-alg JWTs, JWKS key rotation, unconfirmed email rejection, `player`-only sync, role escalation rejection, `aal2` MFA rejection, `clientSessionId` lifecycle, 4-stage revocation recovery & fencing, and fail-closed `503`.

### Task 1.4 — Backend Core Real-Time, Rate Limiting, LiveKit Config & Logging Infrastructure
- **Acceptance Criteria**:
  - Socket.IO gateway foundation (`@nestjs/platform-socket.io`) authenticating handshake JWT + `AccountStatusGuard` + `revocation_in_progress`/`tokens_valid_after`, tracking active `socketId -> { userId, sessionKey }` in memory (`SessionRegistryService`), enforcing per-user socket eviction (`system:force_disconnect`), `user:<userId>` channel subscription, and clean disconnect cleanup.
  - Global/endpoint rate limiting (`@nestjs/throttler` or clean bounded store returning `429 RATE_LIMIT_EXCEEDED` with `Retry-After`) + request payload/WS frame safeguards.
  - Structured JSON logging formatter redacting `Authorization`, JWTs, passwords, and secrets, propagating `correlationId`.
  - LiveKit core service module validating configuration, exposing a non-secret token-minting interface (`POST /api/v1/rooms/:id/voice-token` stays scoped to Phase 3 or foundational service readiness without bypassing Phase 3 room membership), and health/readiness separation (`/api/v1/health` liveness vs. DB check readiness where appropriate).

### Task 1.5 — Admin Control Center Foundation (`apps/admin_web/`)
- **Acceptance Criteria**:
  - Vite + React + TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), Tailwind CSS + shadcn/ui component primitives, TanStack Query, `@supabase/supabase-js`, ESLint + Prettier + Vitest + React Testing Library.
  - `apps/admin_web/.env.example` containing only `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
  - Authenticated Supabase login flow (explicit `local` sign-out scope + `/api/v1/auth/logout` call), role-aware protected admin layout for all 6 admin roles (explicit UX-only note + backend guard enforcement), `/api/v1/health` & `/api/v1/users/me` typed client integration, `401`/`403`/`503` error boundaries, and zero backend secrets in bundle (`npm run build`).
  - Vitest component/integration tests passing.

### Task 1.6 — Flutter User Application Foundation (`apps/user_app/`)
- **Acceptance Criteria**:
  - Valid Flutter project in `apps/user_app/` supporting Android (primary) and Web (secondary) with Riverpod (`flutter_riverpod`), Flame (`flame`), `supabase_flutter`, `flutter_secure_storage`, `socket_io_client`, and `dio` (or `http`).
  - Non-secret `--dart-define` configuration class + `apps/user_app/config.example.json` (no `.env.example` per Task 0.6).
  - Core architecture following `development-standards.md` §4 (`core/`, `features/auth/`, `features/home/`, `games/`, `shared/`), Android release `usesCleartextTraffic="false"` guidance/manifest check, `flutter_secure_storage` token storage abstraction, Supabase Auth + `/api/v1/auth/sync` + `/api/v1/users/me` + Socket.IO reconnect backoff skeleton, and a minimal Flame canvas smoke widget inside `games/` proving Flame integration without computing authoritative scores.
  - `flutter analyze` and `flutter test` unit/widget tests passing.

### Task 1.7 — CI/CD Quality Gates, Documentation Reconciliation & Phase 1 Verification
- **Acceptance Criteria**:
  - GitHub Actions CI workflow (`.github/workflows/ci.yml`) running secret checks (`SEC-01`), backend lint/typecheck/build/unit/E2E/audit, admin web typecheck/build/test, and Flutter analyze/test.
  - Reconcile `README.md`, `docs/roadmap.md`, and `docs/project-status.md`.
  - Run the full phase-wide verification suite after final edits, inspect `git status`, produce `docs/phase-reports/phase-1/phase-1-completion-report.md` (covering Sections A–G and all 19 points), and **stop for ChatGPT review + Project Owner approval**.
