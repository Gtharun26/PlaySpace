# PLAYSPACE — Phase 1 Correction Report (Post-Review Remediation)

> **Document:** `docs/phase-reports/phase-1/phase-1-correction-report.md`
> **Triggered By:** ChatGPT Independent Phase 1 Review (`Verdict: CHANGES REQUIRED`)
> **Date:** 2026-12-14
> **Status:** All Priority 1–6 Corrections Implemented & Locally Verified — **STOPPED at Phase 1 Approval Gate**

---

## 1. Summary of Fixes by Review Priority

### Priority 1 — Authentication and Session Security
1. **Single-Session HTTP & WS Revocation (`session_id` + `clientSessionId`)**:
   - Added `AuthRevocationService.assertSessionNotLoggedOut` enforcing `auth_session_bindings` status checks on **both** HTTP requests (`AccountStatusGuard`) and Socket.IO handshake/command paths (`RealtimeGateway`).
   - Verified JWT `session_id` claims are tombstoned in `auth_session_bindings` upon `POST /api/v1/auth/logout`, blocking any copied/replayed JWT (`401 TOKEN_REVOKED`).
   - Fallback `clientSessionId` sessions require `x-client-session-id` on HTTP calls (and `auth.clientSessionId` on WS); stripping `x-client-session-id` from a copied JWT belonging to an account with cooperative bindings is rejected (`403 INVALID_SESSION_BINDING`), and replaying a logged-out `clientSessionId` is rejected (`401 TOKEN_REVOKED`).
2. **Global Logout Continuation & Post-Restart Worker Recovery**:
   - Added `@AllowDuringRevocation()` strictly to `POST /api/v1/auth/logout-all`. `AccountStatusGuard` continues to enforce JWT validation, `suspended`/`banned`/`deleted` rejection, and `iat <= tokens_valid_after_epoch`, while permitting unexpired tokens to retry/continue an interrupted `revocation_in_progress = true` operation.
   - Added `SupabaseAdminService.revokeUserSessionsByAdmin(userId)` (deleting active sessions from `auth.sessions` over the privileged backend PostgreSQL connection when no caller access JWT remains in memory after a restart) so `AuthRevocationService.recoverIncompleteRevocations` completes `pending_supabase` → `supabase_revoked` → `completed`.
   - Updated `initiateGlobalRevocation` so failed/expired in-progress operations can be cleanly retried inline while healthy active leases coalesce onto the existing `revocation_operation_id`.
3. **Regression Tests Added**: `backend/test/auth-guards.e2e-spec.ts` now verifies replayed JWTs (`session_id` and `clientSessionId`), stripped `x-client-session-id` headers, `logout-all` continuation under `revocation_in_progress`, simulated restart recovery (`worker-after-restart`), and concurrent coalescing.

### Priority 2 — Database Security (`database/migrations/0005_rls_and_grants.sql`)
1. Restricted `authenticated` `SELECT` on `public.users` to non-sensitive profile columns only (`id, username, display_name, avatar_url, created_at, updated_at`), denying direct client reads of `status`, `suspended_until`, `deleted_at`, and revocation columns.
2. Restricted `authenticated` `UPDATE` on `public.notifications` strictly to `(is_read, read_at)`.
3. Restricted `authenticated` `UPDATE` on `public.dm_conversation_participants` strictly to `(last_read_at, is_archived, is_muted)`.
4. Added negative PostgreSQL privilege tests in `backend/test/database-migrations.e2e-spec.ts` confirming `permission denied` on restricted columns while permitted column reads/updates succeed.

### Priority 3 — Dependency Security
1. **Admin Web (`apps/admin_web/`)**: Upgraded `vitest` to `^5.1.2` (compatible with `vite@^6.4.0`, zero `--force` used), resolving all `2` critical (`tinypool`) and `1` moderate (`@vitest/mocker`) advisories. Full `npm audit` and `npm audit --omit=dev` both report **`found 0 vulnerabilities`**.
2. **Backend (`backend/`)**: `npm audit --omit=dev` reports **`found 0 vulnerabilities`**. Full `npm audit` retains `21 moderate severity vulnerabilities` strictly inside `devDependencies` (`glob <= 14.0.5` and `minimatch 7.0.0–11.0.7` via `@nestjs/cli@11` and `jest@29`). Not force-upgraded because `npm audit fix --force` would install `@nestjs/cli@12`, mismatching `@nestjs/*@11`; risk is limited to local/CI dev tooling with zero production runtime exposure.
3. **Flutter (`apps/user_app/`)**: Ran `flutter_tools.snapshot pub outdated` (`dev_dependencies: all up-to-date`; `flutter_riverpod 2.6.1`, `flutter_secure_storage 9.2.4`, plus transitive `js` / `flutter_secure_storage_macos` discontinuation notices documented).

### Priority 4 — Phase 1 Acceptance Criteria Gaps
1. **PostgreSQL Advisory & Row Lock Helpers**: Added `acquireCanonicalPairAdvisoryLock`, `lockCanonicalUserForShare`, and `lockCanonicalUserForUpdate` to `DatabaseService`, wired them into `AuthRevocationService`, and tested them in `database-migrations.e2e-spec.ts`.
2. **ESLint Tooling & CI Gates**: Added `eslint.config.mjs` and `npm run lint` to both `backend/` and `apps/admin_web/`, and enforced `npm run lint` in `.github/workflows/ci.yml`.
3. **`/api/v1/users/me` Auth Flow Integration**: Integrated `adminApi.getMe()` into `AdminAuthProvider` (`apps/admin_web/src/hooks/useAdminAuth.tsx`) and `PlayspaceApiClient.getMyProfile()` into `AuthController._completeBackendSync` (`apps/user_app/lib/features/auth/presentation/auth_controller.dart`), both sending `x-client-session-id` and covered by automated tests.
4. **Flutter Secure Supabase Token Storage**: Added `SecureSupabaseLocalStorage` backed by `PlatformTokenStorage` (`flutter_secure_storage` Android Keystore / volatile memory-only on Web) and wired it into `Supabase.initialize(authOptions: FlutterAuthClientOptions(...))` in `apps/user_app/lib/main.dart`.
5. **Flutter WebSocket Reconnection**: Implemented bounded exponential backoff reconnection (`scheduleReconnect`, `computeReconnectDelay`) on unexpected disconnects/errors in `PlayspaceWsClient` with clean timer cancellation on `disconnect()`/`dispose()`/`system:force_disconnect`.
6. **Flutter CI Version Pinning & Dependency Audit**: Pinned `flutter-version: '3.50.3'` and added `flutter pub outdated` in `.github/workflows/ci.yml`.

### Priority 5 — Database & Verification Limitations
- Explicitly distinguished **PGlite PostgreSQL 17 WASM** (single-connection serialized in-process testing) from **real multi-connection PostgreSQL server** testing.
- Added atomic `SELECT ... FOR UPDATE` room-capacity and `pg_advisory_xact_lock` tests in `database-migrations.e2e-spec.ts`, while honestly noting that multi-connection lock contention against a real PostgreSQL server and live cloud Supabase/LiveKit projects remain unverified external prerequisites.

---

## 2. Final Verification Results (After Final Code Edits)

- **Backend (`backend/`)**: `npm run lint` (0 errors), `npm run typecheck` (0 errors), `npm run build` (passed), `npm test` (`4` suites, `12/12` passed), `npm run test:e2e` (`5` suites, `30/30` passed), `npm audit --omit=dev` (`0` vulnerabilities; dev-only: `21` moderate).
- **Admin Web (`apps/admin_web/`)**: `npm run lint` (0 errors, 1 `react-refresh` warning), `npm run typecheck` (0 errors), `npm run build` (passed), `npm test` (`1` file, `5/5` passed), full `npm audit` (`0` vulnerabilities).
- **Flutter User App (`apps/user_app/`)**: `flutter_tools.snapshot analyze` (`No issues found!`), `flutter_tools.snapshot test` (`7/7` tests passed), `flutter_tools.snapshot pub outdated` (executed).
- **Secret Exclusion (`SEC-01`)**: `git check-ignore` and `apps/` secret scan clean.


---

## Final Remediation Round (P1–P4)

### Finding P1 — Enforce Individual Session Revocation on `POST /api/v1/auth/sync`
- **Root Cause**: `POST /api/v1/auth/sync` uses `@SkipAccountStatus()` for first-time profile bootstrap, and `AuthService.syncProfile()` checked global `tokens_valid_after` but did not enforce `assertSessionNotLoggedOut()` for existing users.
- **Fix**:
  - `backend/src/modules/auth/auth.controller.ts`: Extracts `x-client-session-id` header and passes it to `authService.syncProfile()`.
  - `backend/src/modules/auth/auth.service.ts`: For existing users, calls `registerOrValidateSessionBinding()` (for fallback `clientSessionId`) and `assertSessionNotLoggedOut(userId, sessionId, effectiveClientSessionId)`.
  - `backend/src/modules/auth/auth-revocation.service.ts`: `registerOrValidateSessionBinding()` now throws `401 Unauthorized` (`TOKEN_REVOKED`) when a binding is already `revoked`.
- **Tests (`backend/test/auth-guards.e2e-spec.ts`)**: Verified `/auth/sync` rejects revoked `session_id` (`401`), allows independent `session_id` (`200`), rejects revoked fallback `clientSessionId` (`401`), rejects missing `x-client-session-id` (`403`), and allows valid fallback `clientSessionId` (`200`).

### Finding P2 — Token Refresh, Session Restoration & WS Reconnect Freshness
- **Admin Web (`apps/admin_web/src/hooks/useAdminAuth.tsx`)**: Added startup `getSession()` restoration (`syncProfile` -> `getMe` -> `getAuthenticatorAssuranceLevel()`) and a single `onAuthStateChange` subscription (`TOKEN_REFRESHED`, `SIGNED_IN`, `SIGNED_OUT`) with `subscription.unsubscribe()` cleanup.
- **Flutter User App (`apps/user_app/lib/core/network/ws_client.dart`, `lib/features/auth/presentation/auth_controller.dart`)**: Added `tokenProvider` / `updateAccessToken()` / `resolveReconnectToken()` on `PlayspaceWsClient`, plus `restoreSession()`, `handleAuthEvent()`, and `_subscribeToSupabaseAuth()` (cancelled in `ref.onDispose`) on `AuthController`.
- **Tests**: `apps/admin_web/src/App.test.tsx` (6/6 passed) and `apps/user_app/test/widget_test.dart` (8/8 passed).

### Finding P3 — `SupabaseAdminService.revokeUserSessionsByAdmin` & Recovery
- **Limitation Documented**: Supabase's official `supabase.auth.admin.signOut(jwt, 'global')` requires a user JWT; no `signOutByUserId(userId)` REST endpoint exists. Post-restart `revokeUserSessionsByAdmin` (`DELETE FROM auth.sessions WHERE user_id = $1`) remains **NOT VERIFIED against live Supabase Cloud** (no live Supabase project provisioned). User-initiated retry on `POST /api/v1/auth/logout-all` (`@AllowDuringRevocation()`) uses the official `signOut(jwt, 'global')` API.
- **Tests (`backend/test/auth-guards.e2e-spec.ts`)**: Verified restart recovery from `pending_ws` -> simulated failure (`revocation_attempts >= 1`, `revocation_in_progress = true`) -> retry -> `completed`.

### Finding P4 — Real PostgreSQL Multi-Connection Concurrency & CI Service
- **Added `backend/test/postgres-concurrency.e2e-spec.ts`**: Uses independent `pg.Pool` connections against `TEST_DATABASE_URL` to test `pg_advisory_xact_lock(canonical_pair_lock_key(u1, u2))` contention (release on `COMMIT` and `ROLLBACK`) and concurrent `SELECT ... FOR UPDATE` room capacity (`max_participants = 2`).
- **Updated `.github/workflows/ci.yml`**: Added `postgres:16-alpine` service container and `TEST_DATABASE_URL` to the `backend` job.
- **Local Status**: **SKIPPED locally** (3 tests in `postgres-concurrency.e2e-spec.ts`) because `TEST_DATABASE_URL` / local PostgreSQL server is not installed; PGlite WASM is single-connection/in-process and does not verify multi-connection locking.

### Latest Verification Results
- **Backend (`backend/`)**: `lint` PASS, `typecheck` PASS, `build` PASS, unit tests `4/4 suites (12/12 tests)` PASS, e2e tests `5/6 suites (30/33 tests)` PASS + `1 suite (3 tests)` SKIPPED (`postgres-concurrency.e2e-spec.ts`), `npm audit --omit=dev` `0 vulnerabilities`.
- **Admin Web (`apps/admin_web/`)**: `lint` PASS (0 errors, 1 warning), `typecheck` PASS, `build` PASS, `vitest` `1/1 suite (6/6 tests)` PASS, `npm audit --omit=dev` `0 vulnerabilities`.
- **Flutter (`apps/user_app/`)**: `flutter analyze` PASS (0 issues), `flutter test` `8/8 tests` PASS.
- **SEC-01**: `git check-ignore` PASS, `apps/` secret scan PASS.
