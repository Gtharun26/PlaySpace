# PLAYSPACE — Comprehensive Project Understanding Report

> **Date:** 2026-12-14
> **Prepared By:** Antigravity (Primary Implementation Agent)
> **Purpose:** Establish complete, verified understanding of PLAYSPACE across product vision, approved architecture, repository state, discrepancies/missing decisions, Task 1.1 status, and governance workflow prior to any further implementation.

---

## 1. What PLAYSPACE Is

PLAYSPACE is an all-in-one multiplayer social entertainment platform where users create accounts, manage profiles, discover/connect with friends, create and join social rooms (target: **8–20 participants per room** — an **untested architectural design target**, not a verified capacity claim), communicate via persistent room text chat, 1:1 direct messages, and live WebRTC voice chat, receive notifications, and play multiple server-authoritative 2D mini-games together without leaving their room, earning validated scores and viewing leaderboards.

---

## 2. The Complete User Application (`apps/user_app/`)

- **Stack**: Flutter + Dart (**Android primary**, **Web secondary**), **Riverpod** for state management, **Flame** for 2D mini-games, **LiveKit Flutter SDK** for WebRTC voice, **`socket_io_client`** for real-time Socket.IO events, and **`flutter_secure_storage`** (Android Keystore) for token storage.
- **Capabilities Planned**:
  - Supabase Auth onboarding, login, token refresh, password recovery, and `POST /api/v1/auth/sync` profile bootstrap.
  - Profile and preferences management (`users`, `user_preferences`), friend discovery, requests, friendships, and blocking.
  - Room browser/lobbies, invitations, room creation/joining, persistent room chat, and 1:1 DM inbox/chat (supporting both "Delete for me" and "Delete for everyone").
  - Direct WebRTC voice streaming to LiveKit Cloud using short-lived backend-issued tokens (`POST /api/v1/rooms/:id/voice-token`), microphone controls, and platform-specific audio handling.
  - Embedded Flame 2D mini-games inside Flutter widgets handling rendering, input capture, and interpolation while sending `game:input` to NestJS (never computing authoritative scores locally).
- **Security**: Only non-secret public configuration (`API_BASE_URL`, `WS_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `LIVEKIT_URL`) via `--dart-define` or non-secret templates; `**/android/key.properties` and release keystores excluded from Git; `usesCleartextTraffic="false"` for Android release builds.
- **Current Repo State**: Only `apps/user_app/.gitkeep` exists (uninitialized).

---

## 3. The Complete Admin Portal (`apps/admin_web/`) & Its Six Roles

- **Stack**: Separate **React + TypeScript + Vite** SPA (`strict: true`, `noUncheckedIndexedAccess: true`), **TanStack Query** (server state), **Tailwind CSS + shadcn/ui** (UI), tested via **Vitest + React Testing Library**.
- **Capabilities Planned**: User account lifecycle management, active room monitoring/interventions, mini-game catalog toggles/rules, moderation report & suspicious flag review, case-scoped DM evidence inspection, technical health/operational recovery, read-only analytics, critical platform settings, and audit-log inspection via `/api/v1/admin/*`.
- **Six Least-Privilege Administrative Roles** ([admin-rbac-matrix.md](file:///D:/PLAYSPACE/docs/architecture/admin-rbac-matrix.md)):
  1. `super_admin` — Full platform governance; exclusive authority over `user_roles` assignments/revocations, critical platform settings, platform-wide room closure, and full `audit_logs` reads (protected against removing the last active `super_admin`; break-glass runbook required).
  2. `user_admin` — Views user profiles/statuses, lifts temporary suspensions, and issues/lifts permanent bans for non-admin targets; **cannot** issue temporary suspensions, alter admin accounts, assign roles, or edit game/platform settings.
  3. `game_admin` — Enables/disables mini-games, edits game rules/metadata, reviews gameplay `suspicious_activity_flags`, and aborts `game_sessions` for gameplay/rule violations; cannot punish users or perform infra recovery.
  4. `moderator` — Reviews chat/social `moderation_reports` and chat/spam flags, inspects case-scoped reported chat/DM context, mutes/kicks room participants, **exclusively** issues temporary suspensions (`suspended_until`), and escalates cases to `user_admin`; cannot issue permanent bans, lift/extend suspensions, force-close rooms, or alter admin accounts.
  5. `technical_admin` — Views service health/diagnostics/system metrics and scoped operational `audit_logs`, recovers orphaned/infra-stuck `game_sessions`, and retries failed LiveKit evictions; strictly non-punitive and cannot access DM moderation evidence.
  6. `analyst` — Strictly read-only access to aggregated, non-PII platform analytics; zero write operations or PII/DM/audit access.
- **Security**: UI role hiding is UX-only; every `/api/v1/admin/*` route enforces `JwtAuthGuard` → `AccountStatusGuard` → `RolesGuard`, mandatory `aal2` MFA, and step-up recent authentication for sensitive operations.
- **Current Repo State**: Only `apps/admin_web/.gitkeep` exists (uninitialized).

---

## 4. Backend Architecture & Responsibilities (`backend/`)

- **Architecture**: **NestJS + TypeScript modular monolith** (`backend/src/common/`, `config/`, `modules/`).
- **Planned Domain Modules**: `auth`, `users`, `social`/`friends`, `rooms`, `voice`, `messaging`, `notifications`, `games`, `moderation`, `administration`, `analytics` (plus `health` implemented in Task 1.1).
- **API & Guard Pipeline**: REST under `/api/v1` (admin under `/api/v1/admin/*`), standard `{ success, data, meta }` / `{ success, error, meta }` envelopes (empty body on `204`), `(created_at DESC, id DESC)` cursor pagination on chat/DM history, `400`–`504` error mapping, global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`), Helmet, allowlisted CORS, Swagger (`@nestjs/swagger`, non-production only), and Zod startup validation.
- **Database Access Tiers**: Distinguished across (1) caller-JWT RLS-bound operations, (2) privileged `SUPABASE_SERVICE_ROLE_KEY` PostgREST operations (noting service role **bypasses RLS**), and (3) direct PostgreSQL connection pool / restricted RPCs for row locks (`SELECT ... FOR UPDATE` / `FOR SHARE`), advisory locks (`pg_advisory_xact_lock`), and multi-step atomic transactions.
- **Redis Strategy**: **Deferred** until multi-instance scaling justifies cross-node WebSocket pub/sub or distributed rate limiting; initial single-instance design keeps ephemeral WS socket maps, typing indicators, and active game-loop state in NestJS memory.

---

## 5. Database & Data Relationships (`database/`)

- **Engine**: Supabase PostgreSQL (`auth.users` linked 1:1 via `users.id` PK with `ON DELETE RESTRICT`; zero passwords or auth secrets stored in application tables).
- **All 22 Planned Persistent Entities** ([schema-design.md](file:///D:/PLAYSPACE/database/documentation/schema-design.md)):
  1. Identity & RBAC: `users`, `user_preferences`, `roles`, `user_roles`
  2. Social & Safety: `friend_requests` (`pending`, `accepted`, `rejected`, `cancelled`, `withdrawn` + reverse-pending partial unique check), `friendships` (canonical `user_low_id < user_high_id`), `user_blocks` (bidirectional checks serialized via canonical-pair `pg_advisory_xact_lock`)
  3. Rooms & Chat: `rooms` (capacity `2–20`, deferred host-integrity triggers), `room_members` (partial unique active host + active membership, `SELECT ... FOR UPDATE` join lock), `room_invitations`, `messages` (room chat, `deleted_at` soft delete)
  4. Persistent Alerts: `notifications`
  5. Direct Messaging (1:1): `dm_conversations` (canonical immutable `participant_low_id < participant_high_id` + deferred 2-participant `CONSTRAINT TRIGGER`s), `dm_conversation_participants` (per-user `last_read_at`, `is_archived`, `is_muted`), `direct_messages` (sender trigger + backend content masking on `deleted_for_everyone_at` within configurable 15-min window; no shared `last_message_preview`), `dm_message_deletions` (composite `(message_id, user_id)` PK + participant trigger for "Delete for me")
  6. Mini-Games: `games`, `game_sessions` (`in_progress`, `completed`, `aborted`), `game_scores`
  7. Moderation & Audit: `moderation_reports` (4 mutually exclusive target shapes + cross-table trigger checks), `suspicious_activity_flags`, `audit_logs` (backend-only insert; `UPDATE`/`DELETE` revoked from client and app backend roles)
- **Lifecycle & Privacy**: Core/evidence FKs use `ON DELETE RESTRICT` (`assigned_by` and `reviewed_by` use `ON DELETE SET NULL`); user deletion uses soft-delete + PII anonymization rather than cascading hard deletes; client `anon`/`authenticated` roles have zero access to `audit_logs`, `suspicious_activity_flags`, and `direct_messages`.
- **Current Repo State**: Only `database/migrations/.gitkeep` exists (no SQL migrations yet).

---

## 6. Real-Time Communication & Voice Architecture

- **WebSockets (`Socket.IO`)**: Authenticated at handshake via Supabase JWT + account-status/revocation validation; PostgreSQL membership checked before joining `user:<id>`, `room:<id>`, and `dm:<id>`; re-verified on every sensitive command (`chat:send`, `dm:send`, `dm:typing`, `game:ready`, `game:input`) and pre-delivery; immediate `system:force_disconnect` eviction on suspension/ban/revocation; backend-derived `presence:changed` (clients cannot declare authoritative online/offline status); `dm:typing` command vs. recipient-only `dm:user_typing` event.
- **Voice (`LiveKit + WebRTC`)**: Active room members with `users.status = 'active'` request `POST /api/v1/rooms/:id/voice-token` (under `FOR SHARE` user lock); NestJS mints a short-lived room-scoped LiveKit token; Flutter connects directly to LiveKit Cloud for WebRTC media (**NestJS never relays media**). On ban/suspension, NestJS stops minting tokens and calls `removeParticipant` (tracked via `livekit_eviction_status`), recognizing `removeParticipant` alone does not revoke already-issued unused tokens (mitigated via short TTL + Phase 1 admission/webhook verification). No secret voice recording exists.

---

## 7. Multiplayer Game Architecture

- **Server-Authoritative Design**: Clients render locally in **Flame** and send player inputs (`game:input`), never final scores.
- **Canonical Session Flow**: Host calls `POST /api/v1/rooms/:id/games/sessions` with `Idempotency-Key` (at most one `in_progress` session per room enforced at DB transaction level) → `game:started` broadcast → in-memory authoritative state ticks emitting sequenced `game:state` → reconnect grace window → transactional `game_scores` write + `game:ended` (or `'aborted'` without fabricated scores).
- **Single-Instance Limitations**: With Redis deferred, active game-loop state is ephemeral in single-instance NestJS memory; process restarts transition orphaned `in_progress` `game_sessions` to `'aborted'` cleanly.

---

## 8. Security & Authentication Principles

- **Trust Boundaries**: Untrusted clients never hold `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `LIVEKIT_API_KEY`, or `LIVEKIT_API_SECRET`. RLS protects direct/caller-JWT queries as defense-in-depth, while mandatory NestJS guards protect every endpoint.
- **JWT Verification**: Validate `iss`, `aud`, `exp`, `nbf`, numeric `iat`, strict signing algorithm allowlist, and cached JWKS (rate-limited refresh on unknown `kid`).
- **Onboarding Sync**: `POST /api/v1/auth/sync` is the sole profile-creation path and checks `email_confirmed_at` server-side (`403 EMAIL_NOT_VERIFIED` if unconfirmed), assigning `player` only; `GET /api/v1/users/me` is strictly read-only.
- **Session Logout & Durable Global Revocation**: Ordinary logout uses explicit `local` Supabase sign-out + session-scoped WS disconnection (`session_id` preferred; fallback `clientSessionId` cooperative binding + tombstones). Global/forced revocation acquires canonical per-user row `SELECT ... FOR UPDATE` (serialized against mutation `SELECT ... FOR SHARE`), runs 4 recoverable stages (`pending_ws` → `pending_supabase` → `supabase_revoked` → `completed`) with monotonic `lease_fencing_token` worker safety, advances `tokens_valid_after` (`iat <= tokens_valid_after_epoch` inclusive rejection), fails closed (`503`) on DB outage, and enforces `SEC-01`–`SEC-06`.
- **DM Privacy**: No admin role can browse arbitrary DMs; moderation DM access requires an active `moderation_reports` case, `{moderator, user_admin, super_admin}`, `aal2` + fresh step-up auth, bounded context window, and `DM_EVIDENCE_ACCESSED` audit log.

---

## 9. Complete Eight-Phase Roadmap

1. **Phase 0 — Planning and Architecture**: `COMPLETED` (`21a1161`).
2. **Phase 1 — Foundation and Core Backend**: `IN PROGRESS` (Task 1.1 implemented & remediated awaiting review; env/config, DB migrations, auth/RBAC guards, core infra, Flutter/React foundations pending).
3. **Phase 2 — User and Social System**: `NOT STARTED`.
4. **Phase 3 — Rooms and Multiplayer Platform**: `NOT STARTED`.
5. **Phase 4 — Games Platform**: `NOT STARTED`.
6. **Phase 5 — Admin Portal and Moderation**: `NOT STARTED`.
7. **Phase 6 — Integration and Quality Assurance**: `NOT STARTED`.
8. **Phase 7 — Deployment and Launch**: `NOT STARTED`.

---

## 10. Current Implementation Progress

- **Completed & Pushed**: Phase 0 (`21a1161`) — all 12 planning/architecture docs and `.gitignore` (verified `**/android/key.properties` rule at line 101).
- **Implemented Locally (Uncommitted in `backend/`)**: Task 1.1 `@playspace/backend@0.1.0` core scaffold, Zod startup env validation (`backend/.env.example`), shared `configureApp` security bootstrap, `CorrelationIdMiddleware`, `ResponseEnvelopeInterceptor`, `AllExceptionsFilter`, `HealthController` liveness endpoint, 9 unit tests, and 10 E2E tests.
- **Not Yet Implemented**: `apps/user_app/`, `apps/admin_web/`, `database/migrations/`, `infrastructure/`, `scripts/`, CI/CD (`.github/`), auth guards, DB pools, WebSocket gateways, and domain modules.
- **External Cloud Resources**: `development` and `staging` Supabase and LiveKit Cloud projects are **not yet provisioned or verified**.

---

## 11. Current Task 1.1 Status & Pending Approval

- **Latest Reported Verification (Executed 2026-12-14 after final edits)**:
  - `npm run typecheck` (`tsc --noEmit`): passed (`0` errors)
  - `npm run build` (`nest build`): passed
  - `npm test` (`jest`): `2` suites passed, `9` tests passed
  - `npm run test:e2e` (`jest --config ./test/jest-e2e.json`): `2` suites passed, `10` tests passed
  - `npm audit --omit=dev`: `found 0 vulnerabilities` (`zod` upgraded to `^4.6.7`)
- **Governance State**: **Implemented and locally verified, but NOT yet independently reviewed by ChatGPT or approved by the Project Owner.** Work on Task 1.2 and Git commits/pushes are **paused** pending that gate.

---

## 12. Collaboration Workflow (Antigravity, ChatGPT, Project Owner)

- **Antigravity**: Reads authoritative docs → implements scoped tasks → adds meaningful tests → runs builds/typechecks/tests/audits → updates `docs/project-status.md` and reports honestly → stops at gates.
- **ChatGPT**: Reviews architectural compliance, security posture, test evidence, and phase/milestone reports independently.
- **Project Owner**: Makes product/technical decisions, coordinates review handoffs, and grants explicit authorization to commit, advance milestones, or move between phases.

---

## 13. Comparison Against Existing Documentation: Contradictions, Stale Items & Missing Decisions

### A. Contradictions & Stale Statements in Existing Docs (Observed Directly)
1. **Stale Phase 0 Approval Checklist in [phase-0-plan.md](file:///D:/PLAYSPACE/docs/phase-0-plan.md#L5)**:
   - Line 5 still says Tasks 0.7–0.12 are `NOT STARTED` and Section 6 (lines 188–198) still lists the 7 Phase 0 stack choices as pending approval, whereas [development-standards.md](file:///D:/PLAYSPACE/docs/architecture/development-standards.md#L344-L354) (§15) and [phase-0-completion-report.md](file:///D:/PLAYSPACE/docs/phase-reports/phase-0/phase-0-completion-report.md#L38-L48) record all 7 as **`[Approved]`**. Section 5 of `phase-0-plan.md` also retains old Task 0.7/0.8/0.9/0.10/0.12 blocks (listing Task 0.8 deliverables as `api-contracts.md` / `websocket-contracts.md` instead of `api-realtime-contracts.md`).
2. **Stale `.gitignore` & Library Notes in [environment-readiness.md](file:///D:/PLAYSPACE/docs/architecture/environment-readiness.md#L73)**:
   - Section 3.4 (line 73) and Section 17 (line 202) still state `apps/user_app/android/key.properties` is missing from `.gitignore`, contradicting Sections 18.1 & 18.3 (lines 219, 237) and [.gitignore](file:///D:/PLAYSPACE/.gitignore#L101) where `**/android/key.properties` is already present.
   - Lines 80, 234, and 238 still list `zod vs. Joi` and `development-standards.md` §15 choices as unresolved `[Open Technical Detail]`, even though Zod and all §15 choices are `[Approved]`.
3. **Stale Open Items in [api-realtime-contracts.md](file:///D:/PLAYSPACE/docs/architecture/api-realtime-contracts.md#L348) & [testing-strategy.md](file:///D:/PLAYSPACE/docs/testing/testing-strategy.md#L28)**:
   - `api-realtime-contracts.md` line 348 (`Open Technical Decisions` #1) still leaves `Socket.IO vs. ws` open despite `development-standards.md` §8/§15 approving Socket.IO.
   - `testing-strategy.md` (§2, §3, §4, §19–§21) still lists Riverpod/Bloc, Vitest+RTL, Jest, Socket.IO/`ws`, and `.gitignore` `key.properties` as unresolved.
4. **Pre-Implementation Status in [README.md](file:///D:/PLAYSPACE/README.md#L5)**:
   - `README.md` line 5 still says PLAYSPACE is in Phase 0 planning with no application code yet, while Task 1.1 `backend/` scaffold now exists locally pending review.

### B. Missing Authoritative Roadmap & Open Decisions Requiring Future Confirmation
1. **Missing Detailed Phase 1–7 Plan**: No repository document previously defined numbered Phase 1 tasks (`Task 1.1`, `Task 1.2`, ...) or Phase 2–7 task lists/dependencies. [roadmap.md](file:///D:/PLAYSPACE/docs/roadmap.md) establishes the 8-phase skeleton while leaving granular `Task 1.2+` definitions pending owner/architect confirmation.
2. **Pending Product Policy Decisions**:
   - Deterministic room host-transfer rule (`joined_at ASC`, tie-breaker `user_id ASC`, or room closure) in `api-realtime-contracts.md` §F (`[Recommended — pending product approval]`).
   - Optional user availability states (`away`, `busy`) in `api-realtime-contracts.md` §F.
   - Moderator temporary suspension max duration cap (`admin-rbac-matrix.md` §11).
   - Confirming initial 15-minute (`900s`) "Delete for everyone" limit and whether platform settings use env config or a new `platform_settings` table (not yet in the 22 schema entities).
   - Soft-delete & post-anonymization retention durations (`schema-design.md` §22) and optional DM `delivered_at` delivery receipts (`api-realtime-contracts.md` §E).
3. **Phase 1 `[Open Technical Detail]` Items** (inherited from Tasks 0.7–0.12):
   - Live Supabase `iss`/`aud`/signing algorithm(s), `session_id` JWT claim availability, email-confirmation toggle, and `aal2` / fresh step-up verification mechanism.
   - Web token storage / BFF strategy (`apps/admin_web` and Flutter Web: memory-only vs. `HttpOnly` cookies + CSRF).
   - Exact DB schema extensions for durable revocation/session tombstones, `Idempotency-Key` storage, `game_session_participants`, and `(created_at DESC, id DESC)` composite message indexes; plus canonical per-user lock row choice (`users` vs. dedicated revocation table).
   - Per-repository DB access split (caller JWT vs. service-role PostgREST vs. direct PostgreSQL pool).
   - LiveKit Cloud pre-admission/webhook eviction controls and short-lived token TTL.
   - Rate-limit thresholds, WS payload/frame limits, game disconnect grace period, `suspicious_activity_flags.flag_type` taxonomy, `Technical Admin` audit allowlist, DM evidence context window (`±N`), avatar upload flow (pre-signed vs. proxied), and Break-Glass `Super Admin` runbook.
