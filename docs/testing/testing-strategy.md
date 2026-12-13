# PLAYSPACE Testing Strategy and Phase 0 Readiness Verification (`testing-strategy.md`)

> **Status:** Planned Testing Strategy & Readiness Specification (Phase 0, Task 0.12)
> **Important:** PLAYSPACE is currently in **Phase 0 (Design & Planning)**. No application code, test suites, SQL migrations, or CI/CD pipelines exist yet. **Zero application tests have been executed**; all test suites below are **planned** for Phase 1+.
> **Legend:**
> - **[Approved]**: Established architectural, database, API, security, or RBAC decisions from Tasks 0.1–0.11.
> - **[Recommended]**: Proposed testing standards, tools, and acceptance criteria for review.
> - **[Open Technical Detail]**: Tooling, threshold, or infrastructure decisions requiring confirmation before Phase 1 execution.

---

## 1. Testing Philosophy and Testing Pyramid **[Recommended]**

- **Core Principle**: Every security boundary, data-integrity invariant, and multiplayer contract must be verified by automated tests before merging to `main`.
- **Testing Pyramid**:
  1. **Unit Tests (Base — Fast & Isolated)**: Pure business logic, DTOs, guards, state reducers, Flame game-loop helpers, and Dart/TS utilities.
  2. **Integration & Contract Tests (Middle)**: NestJS modules against isolated PostgreSQL/Supabase test DB, RLS policy tests, REST `/api/v1` contract tests, WebSocket gateway tests, Flutter widget tests, and React component tests.
  3. **End-to-End (E2E) & Real-Device Tests (Top — Targeted)**: Critical cross-stack flows (Auth → Room → Chat → Voice → Game → Score persistence; Admin ban → WS/LiveKit eviction) on Android hardware and supported browsers.
- **Required Test Evidence**: Every test run in CI or local verification must record: command executed, git commit SHA, environment target, pass/fail counts, skipped/relaxed assertions (must be zero for release gates), and failure logs/screenshots where applicable.

---

## 2. Flutter / Dart / Flame Testing **[Recommended & Open Technical Detail]**

- **Unit Tests (`package:test` / `flutter_test`)**: Domain entities, repository mapping, exponential-backoff reconnect logic, and pure Flame game-state helpers.
- **Widget Tests (`WidgetTester`)**: Auth screens, room lobby, chat/DM views, "Delete for me" / "Delete for everyone" UI states, and error handling (`401`/`403`/`503`).
- **Integration & Flame Tests**: `integration_test` package for end-to-end Flutter flows; verify Flame renders server-authoritative `game:state` snapshots without computing authoritative final scores locally **[Approved]**.
- **State Management**: Testing helpers depend on final choice of Riverpod vs. Bloc (**[Open Technical Detail]**).

---

## 3. React / TypeScript / Vite Testing (`apps/admin_web`) **[Recommended & Open Technical Detail]**

- **Unit & Component Tests**: Planned with **Vitest + React Testing Library** (**[Open Technical Detail]** pending `development-standards.md` §15 approval).
- **Coverage**: Role-aware UI rendering across all 6 admin roles, form validation, `401`/`403` handling, and confirmation dialogs for irreversible actions (bans, role changes).
- **Browser / E2E**: Admin login (`aal2` MFA), report escalation, game toggling, and audit-log viewing in supported desktop browsers.

---

## 4. NestJS Backend Testing (`backend/`) **[Recommended & Open Technical Detail]**

- **Unit Tests**: Planned with **Jest** (**[Open Technical Detail]**). Mock external providers (Supabase Auth, LiveKit) to test services, guards, and exception filters in isolation.
- **Integration & E2E Tests**: Planned with **Jest + Supertest** against an isolated test PostgreSQL database, verifying `ValidationPipe`, `JwtAuthGuard` → `AccountStatusGuard` → `RolesGuard`, standard JSON envelopes, and `500`/`502`/`503`/`504` error mapping.

---

## 5. PostgreSQL Schema, Migrations, Constraints, Transactions and RLS Testing **[Approved & Recommended]**

- **Migration & Schema Integrity**: Verify clean forward migrations on an empty PostgreSQL database for all 22 entities (`schema-design.md`).
- **Constraint & Trigger Tests**:
  - Canonical `friendships` (`user_low_id < user_high_id`), `friend_requests` partial unique pending index, `user_blocks` self-block prevention.
  - Deferred `CONSTRAINT TRIGGER`s enforcing **exactly 2 canonical participants** on `dm_conversations`/`dm_conversation_participants` and **active host integrity** across `rooms` and `room_members`.
  - `BEFORE INSERT OR UPDATE` triggers on `direct_messages` (sender membership) and `dm_message_deletions` (participant membership).
  - `moderation_reports` 4-shape `CHECK` + cross-table target validations; `ON DELETE RESTRICT` evidence preservation.
- **RLS & Grant Tests**: Verify `anon`/`authenticated` have zero access to `audit_logs`, `suspicious_activity_flags`, and `direct_messages`, and verify `UPDATE`/`DELETE` on `audit_logs` fail for client and application backend roles.

---

## 6. Supabase Auth, JWT, MFA, Account Lifecycle and Session Revocation Testing **[Approved & Recommended]**

- **JWT Validation**: Reject malformed, tampered, `none`-algorithm, expired (`exp`), not-yet-valid (`nbf`), wrong-`iss`/`aud`, and missing/malformed-`iat` tokens (`401`). Verify JWKS rotation refresh on unknown `kid`.
- **Bootstrap Sync**: `POST /api/v1/auth/sync` rejects unconfirmed `email_confirmed_at` (`403 EMAIL_NOT_VERIFIED`, no profile created) and idempotently creates `player` profile once confirmed; `GET /api/v1/users/me` never creates profiles.
- **MFA (`aal2`) & Step-Up**: Reject `aal1` admin sessions; enforce fresh step-up auth on role changes, bans, critical settings, DM evidence, and full audit reads.
- **Logout & Durable Revocation**: Test `clientSessionId` cooperative binding (rejecting unknown, tombstoned, cross-user, and logout-created IDs with `403 INVALID_SESSION_BINDING`), `revocation_in_progress` + `lease_fencing_token` worker recovery, `FOR SHARE`/`FOR UPDATE` mutation locking, `iat <= tokens_valid_after_epoch` same-second rejection, and fail-closed `503` on DB outage.

---

## 7. API Contract and Negative Authorization Testing **[Approved & Recommended]**

- Verify `/api/v1` prefix, `204 No Content` empty body rule, `(created_at DESC, id DESC)` composite cursor pagination on room/DM history, and `404 RESOURCE_NOT_FOUND` non-leakage on private rooms/DMs.
- Negative authorization matrix: test unauthenticated (`401`), suspended/banned (`403`), and cross-user IDOR (`403`/`404`) across every endpoint.

---

## 8. WebSocket Security Testing **[Approved & Recommended]**

- **Handshake & Channel Auth**: Reject invalid/revoked JWTs at handshake; verify PostgreSQL membership before joining `user:<id>`, `room:<id>`, or `dm:<id>`.
- **Per-Command & Pre-Delivery**: Re-verify membership, `users.status`, and bidirectional `user_blocks` on `chat:send`, `dm:send`, `dm:typing`, `game:input`.
- **Eviction & Reconnect**: Verify immediate `system:force_disconnect` + socket close on ban/suspension/global logout, and full re-validation on reconnect.
- **Abuse Prevention**: Verify frame-size limits, rate-limiting, and `clientMessageId` deduplication.

---

## 9. LiveKit Security and Voice Connectivity Testing **[Approved & Open Technical Detail]**

- **Token Issuance**: `POST /api/v1/rooms/:id/voice-token` succeeds only for active `room_members` with `users.status = 'active'` and returns short-lived token scoped to `roomId` + `userId`.
- **Eviction & Statuses**: Verify `removeParticipant` disconnects active voice sessions on ban/suspension, `livekit_eviction_status` tracks `'pending'`/`'completed'`/`'exhausted_manual_intervention_required'`, and Phase 1 admission/webhook controls (**[Open Technical Detail]**) mitigate unused-token re-entry.

---

## 10. DM Privacy, Deletion, Blocking, Moderation Evidence and Audit-Log Testing **[Approved]**

- **Blocking**: Concurrent block + DM send serialized via canonical pair `pg_advisory_xact_lock`; blocked users cannot send friend requests, DMs, room invites, or receive notifications/typing events; historical DMs remain visible.
- **Dual DM Deletion**:
  - *Delete for me*: `dm_message_deletions` hides message only for requester (history + unread counts); other user still sees it.
  - *Delete for everyone*: Sender-only within 15-minute configurable window (`403 DELETE_WINDOW_EXPIRED` after); masks `content`, emits `dm:message_deleted`, and preserves evidence for moderation.
- **Moderation & Audit**: DM evidence requires active `moderation_reports` case + `aal2` + step-up + `DM_EVIDENCE_ACCESSED` audit log; no unrestricted DM browsing.

---

## 11. Game Server-Authority, Room Capacity, Concurrency and Anti-Cheat Testing **[Approved]**

- **Room Capacity & Host Integrity**: Concurrent `POST /api/v1/rooms/:id/join` requests serialized via `SELECT ... FOR UPDATE` on `rooms` never exceed `max_participants` (8–20 target); earliest-joined host transfer (`joined_at ASC`, `user_id ASC`) or room closure satisfies deferred host-integrity triggers.
- **Game Authority & Idempotency**: `POST /api/v1/rooms/:id/games/sessions` enforces `Idempotency-Key` and at most one `in_progress` session per room; clients cannot submit final scores; orphaned `in_progress` sessions transition to `'aborted'` on NestJS restart.

---

## 12. Admin RBAC and Privilege-Escalation Testing **[Approved]**

- Verify all `/api/v1/admin/*` endpoints against `admin-rbac-matrix.md` across all 6 admin roles + `player` + `Room Host`.
- Verify `Moderator` cannot issue permanent bans, lift/extend suspensions, or force-close rooms; `User Admin` cannot issue temporary suspensions or alter admin accounts; `Game Admin` vs. `Technical Admin` session recovery separation; last active `super_admin` cannot be removed/banned; and internal force-revocation is not exposed as an ordinary HTTP route.

---

## 13. Security Testing, Dependency Scanning and Secret-Leak Prevention **[Recommended]**

- Verify `SEC-01` through `SEC-06` (`environment-readiness.md` §19), including fixing the `**/android/key.properties` `.gitignore` gap before Phase 1 Android release signing.
- Run `npm audit` / Dependabot / `dart pub` dependency checks and pre-commit/CI secret scanning.

---

## 14. CI/CD Quality Gates and Automated Test Execution **[Recommended]**

- Pull Requests to `main` must pass: formatting/linting (`dart format`, `flutter analyze`, ESLint, Prettier), TypeScript `strict` build, unit/integration/RLS test suites, and secret-exclusion checks before merge.

---

## 15. Performance, Load, Stress and Capacity Testing **[Recommended & Open Technical Detail]**

- **Design Target (Untested)**: **8–20 concurrent participants per room** (`system-architecture.md` §12).
- **Planned Benchmarks**: Measure WebSocket broadcast latency, Flame state-sync frame stability, PostgreSQL `SELECT ... FOR UPDATE` / `pg_advisory_xact_lock` contention, and LiveKit audio bandwidth at 8–20 players per room during Phase 1/staging. *(No performance measurements have been executed yet.)*

---

## 16. Real-Device and Browser Testing **[Recommended]**

- **Android (Primary)**: Test on physical Android device(s) for `flutter_secure_storage` (Android Keystore), microphone permissions, audio focus, background/foreground WebSocket reconnects, and Flame touch input.
- **Web (Secondary)**: Test Flutter Web and React Admin (`apps/admin_web`) on Chrome, Edge, and Firefox for WebRTC audio autoplay policies, CORS, and CSP compliance.

---

## 17. Test Data, Fixtures, Isolation, Cleanup and Reproducibility **[Recommended]**

- Use deterministic factories/seeders for `users`, `roles`, `rooms`, `games`, and `moderation_reports` in an isolated test database; wrap unit/integration DB tests in transactions or truncate/reset between suites so tests are order-independent and reproducible.

---

## 18. Bug Severity, Reporting, Regression and Release Acceptance Standards **[Recommended]**

- **Severity**: `S0 Critical` (security bypass, secret leak, data loss) | `S1 High` (broken core flow, auth/RBAC failure) | `S2 Medium` (non-blocking UI/edge bug) | `S3 Low` (cosmetic).
- **Release Gate**: Zero open `S0`/`S1` defects; every fixed bug requires a regression test before closure.

---

## 19. Phase 1 Implementation Prerequisites **[Approved & Recommended]**

1. Update `.gitignore` to exclude `**/android/key.properties` and verify with `git check-ignore`.
2. Approve the unresolved technical decisions in `development-standards.md` §15 and Sections 21–22 below.
3. Provision separate `development` and `staging` Supabase and LiveKit Cloud projects.
4. Create `backend/.env.example`, `apps/admin_web/.env.example`, and Flutter `--dart-define` config template.
5. Initialize `apps/user_app`, `apps/admin_web`, `backend`, and Phase 1 SQL migrations.

---

## 20. Measurable Phase 0 Readiness Checklist **[Recommended]**

| Gate ID | Criterion | Verification Method | Status |
| :--- | :--- | :--- | :---: |
| **P0-01** | Monorepo & Git preserved | `D:\PLAYSPACE` structure + `.git` intact | `PASSED` (Task 0.4) |
| **P0-02** | Architecture & Standards documented | `system-architecture.md` & `development-standards.md` | `PASSED` (Tasks 0.5–0.6) |
| **P0-03** | Logical DB & 22 entities designed | `schema-design.md` | `PASSED` (Task 0.7) |
| **P0-04** | API & WebSocket contracts defined | `api-realtime-contracts.md` | `PASSED` (Task 0.8) |
| **P0-05** | Auth & RBAC boundaries defined | `authentication-authorization-boundaries.md` & `admin-rbac-matrix.md` | `PASSED` (Tasks 0.9–0.10) |
| **P0-06** | Security & environment readiness defined | `environment-readiness.md` | `PASSED` (Task 0.11) |
| **P0-07** | Testing strategy & readiness gate defined | `testing-strategy.md` | `PASSED (Task 0.12 — planning/documentation)` |
| **P0-08** | Open decisions & `.gitignore` gap documented for Phase 1 | Sign-off on §21–§22 + Phase 1 `.gitignore` fix | `CONDITIONAL — Phase 1 prerequisites` |

---

## 21. Risk Register & Unresolved Testing Decisions **[Open Technical Detail]**

| Risk | Severity | Impact | Mitigation |
| :--- | :---: | :--- | :--- |
| **No automated test runners/CI exist yet** | High | Regressions undetected once coding starts | Initialize Jest, Vitest, `flutter_test`, and CI gates at start of Phase 1 |
| **Unverified LiveKit WebRTC & Flame latency** | Medium | Audio/sync degradation at 8–20 players | Benchmark on real Android + Web in staging before release |
| **Missing `testing` Supabase project** | Medium | RLS/trigger tests cannot run without isolated DB | Provision dev/test Supabase instances in Phase 1 |

**Unresolved Decisions**:
1. Confirm Jest/Supertest (`backend`), Vitest + React Testing Library (`apps/admin_web`), and Flutter state management (Riverpod vs. Bloc).
2. Confirm WebSocket adapter (Socket.IO vs. `ws`) and E2E browser runner (e.g., Playwright for `apps/admin_web`).
3. Confirm target code-coverage thresholds for Phase 1 PR gates.

---

## 22. Phase 0 Completion Verdict Framework **[Recommended]**

- **`PASSED`**: All Tasks 0.1–0.12 approved, all Phase 0 deliverables consistent, and open implementation decisions documented/accepted to begin Phase 1.
- **`CONDITIONAL`**: All Phase 0 documents complete, but specific non-blocking decisions (e.g., library selections in `development-standards.md` §15 or `.gitignore` `key.properties` fix) must be resolved as the first step of Phase 1.
- **`NOT PASSED`**: Critical architectural, security, or data-integrity contradictions remain unresolved.
