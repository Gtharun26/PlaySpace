# PLAYSPACE Security and Environment Readiness (`environment-readiness.md`)

> **Status:** Planned Security & Environment Readiness Specification (Phase 0, Task 0.11)
> **Important:** PLAYSPACE is currently in **Phase 0 (Design & Planning)**. No application code, SQL migrations, `.env` files, or production infrastructure exist yet, and **the project is NOT production-ready**. All security controls below are marked accurately using:
> - **[Approved]**: Established architectural or security decisions from Tasks 0.1–0.10.
> - **[Recommended]**: Proposed operational, environment, or security controls for review.
> - **[Open Technical Detail]**: Unresolved decisions or configurations requiring Phase 1 implementation/verification.

---

## 1. Security Architecture Overview and Trust Boundaries **[Approved]**

PLAYSPACE separates untrusted clients from privileged backend and data-plane infrastructure:
- **Untrusted Zone**: `apps/user_app/` (Flutter + Dart + Flame; Android primary, Web secondary) and `apps/admin_web/` (React + TypeScript + Vite). Clients hold **only public configuration** (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, public API/WS URLs, `LIVEKIT_URL`) and user-scoped JWTs. UI role hiding is UX-only.
- **Trusted Application Backend Zone**: `backend/` (NestJS + TypeScript modular monolith). Holds `SUPABASE_SERVICE_ROLE_KEY`, privileged direct PostgreSQL credentials, and `LIVEKIT_API_SECRET` strictly in server-side environment variables. Every applicable protected request passes through the mandatory authentication, account-status, and authorization guard pipeline (`JwtAuthGuard` → `AccountStatusGuard` → `RolesGuard`). Canonical `FOR SHARE` / `FOR UPDATE` row locks and advisory locks are applied **only** to workflows requiring concurrency protection, account-state consistency, revocation safety, or atomic state transitions—not to every ordinary read or request.
- **Identity & Data Zone**: Supabase Auth (`auth.users`, MFA `aal2`, JWT issuance) and Supabase PostgreSQL (22 persistent entities with Row Level Security defense-in-depth).
- **Voice Media Zone**: LiveKit Cloud (WebRTC media streams flow directly between clients and LiveKit using short-lived backend-issued tokens; NestJS never relays voice media).
- **Deferred Caching/Pub-Sub**: Redis remains **deferred** until scaling technically justifies it.

---

## 2. Environment Separation **[Recommended]**

| Environment | Purpose | Data & Services Isolation | Logging & Debug Policy |
| :--- | :--- | :--- | :--- |
| **Local Development** | Individual feature development on developer machines | Dedicated dev Supabase project + dev LiveKit project (or local Supabase CLI); non-production test accounts only | `debug` logging enabled locally; secrets still redacted from logs |
| **Testing (CI / Automated)** | Automated unit, integration, widget, component, API/WS, and RLS tests | Ephemeral/isolated test database or mocked providers; zero access to staging or production credentials | Deterministic test config; fail fast on missing test env vars |
| **Staging** | Pre-release integration, LiveKit WebRTC, Android AAB, and migration dry-runs | Dedicated staging Supabase, LiveKit, PaaS backend, and static web hosts; **strictly isolated** from production data | Production-like TLS, CORS, and `aal2` MFA enforcement enabled |
| **Production** | Live user & admin traffic | Dedicated production Supabase (with backups/PITR), LiveKit Cloud, PaaS backend, and static hosts; strict least-privilege IAM | Structured JSON logs (`info`/`warn`/`error`); zero debug/stack-trace exposure |

---

## 3. Environment Variable Inventory (Names & Classification Only) **[Recommended & Approved]**

> **Security Rule**: Never include actual values, keys, passwords, or tokens in documentation or Git.

### 3.1 NestJS Backend (`backend/`)
| Variable Name | Purpose | Required Environments | Classification |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | Runtime mode (`development`, `test`, `production`) | All | Public Config |
| `PORT` | HTTP/WS listening port | All | Public Config |
| `CORS_ORIGINS` | Allowed origin allowlist (`apps/admin_web`, Flutter Web) | All | Public Config |
| `SUPABASE_URL` | Target Supabase project URL | All | Public Config |
| `SUPABASE_ANON_KEY` | Public/publishable Supabase key (for user-scoped JWT client calls) | All | Public (Client-Safe, RLS-Bound) |
| `SUPABASE_SERVICE_ROLE_KEY` | Privileged Supabase key (bypasses RLS) | All | **Backend-Only Secret** |
| `DATABASE_URL` | Direct PostgreSQL connection string for `FOR UPDATE`/`FOR SHARE`, advisory locks & transactions | All | **Backend-Only Secret** |
| `SUPABASE_JWKS_URL` / `SUPABASE_JWT_ISSUER` / `SUPABASE_JWT_AUDIENCE` | JWT verification endpoints & expected `iss`/`aud` claims | All | Public / Config |
| `LIVEKIT_URL` | LiveKit Cloud WebSocket URL | All | Public Config |
| `LIVEKIT_API_KEY` | LiveKit server API identifier | All | **Backend-Only Secret** (paired with secret) |
| `LIVEKIT_API_SECRET` | Signs short-lived LiveKit voice access tokens | All | **Backend-Only Secret** |
| `DM_DELETE_FOR_EVERYONE_WINDOW_SECONDS` | Configurable DM deletion limit (initial default: `900` = 15 minutes) | All | Config **[Open Technical Detail]** |

### 3.2 React Admin Control Center (`apps/admin_web/`)
| Variable Name | Purpose | Required Environments | Classification |
| :--- | :--- | :--- | :--- |
| `VITE_API_BASE_URL` | NestJS `/api/v1` base URL | All | Public Config |
| `VITE_SUPABASE_URL` | Supabase Auth URL | All | Public Config |
| `VITE_SUPABASE_ANON_KEY` | Supabase public anon key | All | Public (RLS-Bound) |

### 3.3 Flutter User App (`apps/user_app/` via `--dart-define` or non-secret template)
> **Rule (Task 0.6)**: Do not require an `.env.example` for Flutter; `--dart-define` and bundled Flutter configs are **not** secret storage.

| Variable Name | Purpose | Required Environments | Classification |
| :--- | :--- | :--- | :--- |
| `API_BASE_URL` | NestJS `/api/v1` base URL | All | Public Config |
| `WS_URL` | NestJS WebSocket endpoint URL | All | Public Config |
| `SUPABASE_URL` | Supabase Auth URL | All | Public Config |
| `SUPABASE_ANON_KEY` | Supabase public anon key | All | Public (RLS-Bound) |
| `LIVEKIT_URL` | LiveKit Cloud WebRTC URL | All | Public Config |

### 3.4 `.gitignore` Verification Findings (Inspected via `git check-ignore -v`)
- **Verified Ignored**: `.env`, `.env.local`, `backend/.env`, `backend/.env.production`, `apps/admin_web/.env`, `apps/admin_web/.env.production`, `*.jks`, `*.keystore`, `*.key`, `*.pem`, `*.p12`, `**/android/local.properties`. (`.env.example` templates are properly unignored via `!.env.example`.)
- **Gap Identified**: `apps/user_app/android/key.properties` is **NOT** currently matched by `.gitignore`. **Phase 1 Prerequisite**: Add `**/android/key.properties` (and `key.properties`) to `.gitignore` before configuring Android release signing.

---

## 4. Secret Management, Rotation, Access Control and Leak Response **[Recommended]**

- **Storage**: Local dev secrets reside strictly in untracked `.env` files (or OS secret stores); staging/production secrets reside in hosting-provider/CI encrypted secret stores (e.g., GitHub Actions Secrets, PaaS env vaults).
- **Startup Validation**: NestJS validates all required environment variables at startup (`zod` or `Joi` — **[Open Technical Detail]**) and fails fast if missing or malformed.
- **Rotation Policy**: Schedule periodic rotation for `LIVEKIT_API_SECRET`, `DATABASE_URL` passwords, and `SUPABASE_SERVICE_ROLE_KEY`, plus immediate rotation on suspected exposure or team offboarding.
- **Leak Response Playbook**:
  1. Immediately revoke and rotate the exposed credential (`SUPABASE_SERVICE_ROLE_KEY`, `LIVEKIT_API_SECRET`, DB password, or Android keystore).
  2. Trigger global session revocation (`POST /api/v1/auth/logout-all` / internal security force-revocation) if user/admin tokens were exposed.
  3. Inspect `audit_logs`, PaaS access logs, and Supabase logs for unauthorized activity.
  4. Scrub leaked commit history if pushed (`git filter-repo`) and verify `.gitignore` / pre-commit secret scanning.

---

## 5. Supabase Auth, JWT Verification, MFA, Account Lifecycle and Session Security **[Approved]**

Preserves all Task 0.9 rules (`authentication-authorization-boundaries.md`):
- **JWT Validation**: Verify signature via cached Supabase JWKS (refreshing on unknown `kid`), strict algorithm allowlist, `iss`, `aud`, `exp`, `nbf`, and valid numeric `iat`.
- **Verification & Sync**: `POST /api/v1/auth/sync` verifies `email_confirmed_at` server-side before creating `users` + `user_preferences` (`403 EMAIL_NOT_VERIFIED` if unconfirmed).
- **MFA & Step-Up**: All `/api/v1/admin/*` sessions require `aal2` MFA; sensitive mutations/reads (`user_roles`, permanent bans, critical settings, DM evidence, full `audit_logs`) require fresh step-up authentication.
- **Logout & Durable Revocation**: Single-session local logout (`POST /api/v1/auth/logout` + Supabase `local` scope), global sign-out (`POST /api/v1/auth/logout-all` with 4-stage `revocation_in_progress`, `lease_fencing_token` worker recovery, `iat <= tokens_valid_after_epoch` inclusive check), and fail-closed `503` on DB unavailability.

---

## 6. PostgreSQL Security, RLS, Grants, Service-Role Restrictions, Backups and Recovery **[Approved & Recommended]**

- **Service-Role vs. Direct DB Access**: `SUPABASE_SERVICE_ROLE_KEY` **bypasses RLS** and stays strictly backend-only; locking/transactional workflows (`SELECT ... FOR UPDATE`, `pg_advisory_xact_lock`, `SELECT ... FOR SHARE` on the canonical per-user row) execute over a direct backend PostgreSQL pool or restricted RPCs.
- **RLS & Grants**: Enable RLS on all applicable application tables (`schema-design.md`); deny direct client privileges (`anon`/`authenticated`) on `audit_logs`, `suspicious_activity_flags`, and `direct_messages`; revoke `UPDATE`/`DELETE` on `audit_logs` from client and application backend roles.
- **Evidence Preservation**: `ON DELETE RESTRICT` on evidence-sensitive FKs and `users.id → auth.users(id)`, coordinated via soft deletion and profile anonymization.
- **Backups & Recovery**: Enable automated daily Supabase PostgreSQL backups (and Point-in-Time Recovery if tier permits **[Open Technical Detail]**) and test restore drills in staging before launch.

---

## 7. NestJS Backend Security **[Approved & Recommended]**

- **Validation & Sanitization**: Global `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`); strict payload length limits; parameterized queries/ORM preventing SQL injection; plain-text/escaped output preventing stored XSS.
- **Rate Limiting**: Per-user and per-IP throttling on auth sync, friend requests, messages, `/voice-token`, and WebSocket commands (`429 RATE_LIMIT_EXCEEDED`).
- **CORS & Security Headers**: Explicit `CORS_ORIGINS` allowlist (never `*` with credentials); apply HTTP security headers (`helmet`, `X-Content-Type-Options`, `Strict-Transport-Security`, CSP where applicable).
- **CSRF**: Stateless Bearer JWT REST APIs are not cookie-auth CSRF-vulnerable; if an `HttpOnly` cookie BFF is chosen for Web token storage (**[Open Technical Detail]**), enforce `SameSite=Lax`/`Strict` plus CSRF token/Origin validation.
- **Error Handling & Logging**: Global exception filter mapping `400`–`504` envelopes without exposing stack traces or SQL internals; structured JSON logs with `correlationId` and mandatory secret/JWT redaction.
- **Dependency Security**: Pin lockfiles (`package-lock.json`/`pnpm-lock.yaml`), run `npm audit` / Dependabot alerts in CI before merging.

---

## 8. Flutter Client Security and Local Storage **[Approved & Recommended]**

- **Android Token Storage**: Use `flutter_secure_storage` backed by Android Keystore for Supabase refresh/access tokens; never store tokens in unencrypted `SharedPreferences`.
- **Android Release Signing**: Store release `.jks`/`.keystore` and `key.properties` outside Git (local secure vault + encrypted CI secrets); add `**/android/key.properties` to `.gitignore`.
- **Flutter Web Storage**: Follows Task 0.9 Web token storage evaluation (**[Open Technical Detail]**); never bundle `SUPABASE_SERVICE_ROLE_KEY` or `LIVEKIT_API_SECRET`.
- **Client Integrity**: Flame mini-games send inputs (`game:input`) only; clients never compute authoritative scores. Enforce `usesCleartextTraffic="false"` on Android release builds (HTTPS/WSS only).

---

## 9. React Admin Security **[Approved & Recommended]**

- **Backend-Enforced RBAC**: UI route/button hiding in `apps/admin_web` is UX-only; every `/api/v1/admin/*` call is enforced by `JwtAuthGuard` → `AccountStatusGuard` → `RolesGuard` (`aal2` + step-up where required).
- **XSS / CSP Hardening**: Avoid `dangerouslySetInnerHTML`, enforce strict Content Security Policy (CSP) headers on static hosting, and avoid persistent `localStorage` token storage if BFF/memory-only storage is adopted (**[Open Technical Detail]**).
- **Public Env Only**: Only `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY` may exist in Vite client code.

---

## 10. WebSocket Security **[Approved & Recommended]**

- **Handshake & Re-Validation**: Authenticate JWT + `AccountStatusGuard` + `revocation_in_progress` / `iat <= tokens_valid_after_epoch` on handshake and reconnect; verify PostgreSQL membership before joining `user:<id>`, `room:<id>`, or `dm:<id>` channels; re-check membership, `users.status`, and bidirectional `user_blocks` on every sensitive command (`chat:send`, `dm:send`, `game:input`).
- **Abuse Prevention**: Enforce max frame size limits, per-user concurrent socket limits, and per-event rate limits; validate every command DTO (`WsException` on invalid input).
- **Immediate Eviction**: Emit `system:force_disconnect` and close sockets immediately on suspension, ban, global sign-out, or forced revocation.

---

## 11. LiveKit Security **[Approved & Open Technical Detail]**

- **Short-Lived Token Issuance**: Only `POST /api/v1/rooms/:id/voice-token` (requiring active `room_members` + `users.status = 'active'` + `FOR SHARE` check) mints LiveKit tokens using backend-only `LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET`.
- **Room Permissions & Direct Media**: Scope tokens strictly to the target `roomId` and `userId`; WebRTC media flows directly between client and LiveKit Cloud.
- **Ban/Eviction Controls**: Stop issuing tokens immediately, call LiveKit `removeParticipant` (tracked via `livekit_eviction_status`), bound unused-token risk with short TTL, and verify LiveKit pre-admission / `participant_joined` webhook controls in Phase 1 (**[Open Technical Detail]**).

---

## 12. DM Privacy, Moderation Evidence, Audit Logs and Retention **[Approved]**

- **DM Privacy**: No admin/moderator role grants unrestricted DM browsing; `/api/v1/admin/moderation-reports/:id/dm-evidence` requires `{moderator, user_admin, super_admin}`, `aal2` + fresh step-up auth, an active `moderation_reports` case, bounded message context, and mandatory `DM_EVIDENCE_ACCESSED` `audit_logs` entry.
- **No Secret Voice Recording**: PLAYSPACE never records private voice conversations.
- **Audit-Log Protection**: Backend-only insertion, `UPDATE`/`DELETE` revoked for client and application roles, no secrets or full DMs in `audit_logs.metadata`, and full reads restricted to `Super Admin` (scoped operational views for `Technical Admin`).
- **Retention**: Soft deletion (`deleted_at` / `deleted_for_everyone_at`) and profile anonymization preserve moderation/audit evidence; exact retention durations remain an **[Open Technical Detail]**.

---

## 13. File Upload and User-Generated Content Security **[Recommended & Open Technical Detail]**

Even if avatar/media uploads are deferred or limited in early Phase 1, any upload implementation must enforce:
- Authenticated upload (`JwtAuthGuard` + `AccountStatusGuard` + rate limits).
- Strict MIME allowlist (`image/jpeg`, `image/png`, `image/webp`) with **magic-byte content verification** (never trusting filename extensions).
- Enforced max file size (`413 Payload Too Large` on excess).
- Server-generated UUID object keys isolated by `userId` (preventing path traversal or overwrite).
- Private/controlled storage access permissions and server-side completion verification before storing URLs.

---

## 14. Logging, Monitoring, Alerting, Incident Response and Audits **[Recommended]**

- **Logging**: Structured JSON logs with `correlationId`, timestamp, module, and redacted PII/secrets.
- **Monitoring & Alerting**: Track HTTP `5xx` spikes, DB connection errors (`503`), failed auth/JWT spikes, `revocation_in_progress` stuck worker alerts, and `livekit_eviction_status = 'exhausted_manual_intervention_required'` alerts.
- **Incident Response**: Triage → contain (global revocation / maintenance mode / key rotation) → preserve `audit_logs` & logs → remediate → post-incident review.
- **Security Audits**: Periodic review of `audit_logs`, `user_roles` membership, RLS policies, and dependency advisories.

---

## 15. Backup, Restore, Disaster Recovery and Business Continuity **[Recommended & Open Technical Detail]**

- **Database**: Daily automated Supabase backups; verify restore procedures in staging (RPO/RTO targets depend on chosen Supabase tier **[Open Technical Detail]**).
- **Stateless Backend**: NestJS modular monolith can be redeployed cleanly from Git + PaaS env secrets; upon restart, orphaned `in_progress` `game_sessions` transition to `'aborted'` and leased recovery workers resume incomplete `revocation_in_progress` operations.
- **Keystore & Config Continuity**: Maintain encrypted offline backup of Android release signing keystore and infrastructure-as-code / deployment manifests in `infrastructure/`.

---

## 16. Deployment and Infrastructure Security **[Approved & Recommended]**

- **Transport**: Enforce HTTPS and WSS everywhere (`TLS 1.2+`); redirect HTTP → HTTPS.
- **Hosting Isolation**: Separate staging and production deployments across PaaS (`backend`), static hosting (`apps/admin_web`, Flutter Web), Supabase, and LiveKit Cloud.
- **Free-Tier Awareness**: Free tiers may impose sleep/cold-start behavior, DB connection limits, and LiveKit participant caps; monitor quotas before scaling.

---

## 17. Environment Security Checklist **[Recommended]**

- **Development**:
  - [ ] Dev-only Supabase & LiveKit projects; zero production credentials on developer machines
  - [ ] `.gitignore` updated with `**/android/key.properties` and verified against all secret patterns
- **Testing**:
  - [ ] Isolated test database/mocks; automated auth, RBAC, RLS, and `audit_logs` test suites passing
- **Staging**:
  - [ ] Staging HTTPS/WSS, strict `CORS_ORIGINS`, `aal2` MFA, and backup-restore drill verified
- **Production**:
  - [ ] Startup env validation enabled; `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, and `LIVEKIT_API_SECRET` in server vault only
  - [ ] `audit_logs` append-only grants and RLS policies verified in production Supabase
  - [ ] Android release keystore secured in encrypted CI/offline vault; `usesCleartextTraffic="false"`

---

## 18. Risk Register, Unresolved Decisions and Phase 1 Prerequisites

### 18.1 Security Risk Register
| Risk | Severity | Impact | Mitigation | Status |
| :--- | :---: | :--- | :--- | :--- |
| **`android/key.properties` missing from `.gitignore`** | High | Accidental commit of Android signing passwords/keystore path | `**/android/key.properties` added to `.gitignore` (line 101) and verified via `git check-ignore -v` | **Resolved** |
| **Service-role key leaked to client** | Critical | Complete RLS bypass and full database compromise | Keep strictly in backend vault; CI secret scanning; code review checks | Mitigated by Design (Pending Implementation) |
| **Unused LiveKit token after ban/suspension** | Medium | Banned user attempts voice join during short TTL window | Short TTL + `removeParticipant` + verify LiveKit webhook/admission in Phase 1 | Open Technical Detail |
| **Web token XSS / CSRF exposure** | High | Admin or Web user session hijack | Memory-only access token / `HttpOnly` `SameSite` BFF + strict CSP | Open Technical Detail |
| **Free-tier DB connection / PaaS exhaustion** | Medium | `503` fail-closed outages during room/auth bursts | Bounded pools, rate limiting, quota monitoring, upgrade path | Monitored Risk |
| **Unverified JWT `session_id` claim fallback** | Medium | Cooperative-only single-session logout if `session_id` absent | Verify Supabase `session_id` in Phase 1; retain `clientSessionId` tombstones | Open Technical Detail |

### 18.2 Unresolved Decisions (`[Open Technical Detail]`)
1. Exact Supabase JWT signing algorithm, `iss`, `aud`, and `session_id` claim availability.
2. Email verification enforcement policy & server-side `email_confirmed_at` lookup method.
3. Web token storage / BFF strategy (`apps/admin_web` and Flutter Web).
4. Fresh-authentication (`step-up`) & `aal2` verification mechanism, plus `Super Admin` break-glass runbook.
5. Canonical per-user lock row (`users` vs. dedicated revocation record), durable revocation/tombstone schema, and status-cache TTL.
6. Per-repository DB access split (user-scoped JWT vs. service-role PostgREST vs. direct PostgreSQL pool).
7. LiveKit admission/webhook controls & exact short-lived token TTL.
8. Startup env validation library (`zod` vs. `Joi`), `platform_settings` persistence, retention durations, and RPO/RTO backup targets.

### 18.3 Phase 1 Implementation Prerequisites
1. ~~Update `.gitignore` to exclude `**/android/key.properties` and verify with `git check-ignore`~~ — **Resolved** (verified ignored via `.gitignore:101`).
2. Resolve and approve pending technical/library choices (`development-standards.md` §15 and §18.2 above).
3. Provision separate `development` and `staging` Supabase and LiveKit projects.
4. Create `backend/.env.example`, `apps/admin_web/.env.example`, and Flutter `--dart-define` config template.
5. Author Phase 1 SQL migrations (22 tables, RLS policies, deferred triggers, `audit_logs` grant revocations) and verify via automated tests.

---

## 19. Measurable Security Verification Checklist (Future Implementation) **[Recommended]**

| Check ID | Verification Criterion | Measurable Pass Condition |
| :--- | :--- | :--- |
| **SEC-01** | Secret Exclusion | `git check-ignore` confirms actual `.env` files, local/production env variants (e.g., `.env.local`, `.env.production`), signing keystores (`*.jks`, `*.keystore`), `key.properties`, private keys (`*.key`), and certificates (`*.pem`, `*.p12`) are ignored; `git check-ignore -v .env.example` (and nested `.env.example` templates) confirms example templates remain **not ignored** / trackable; and zero actual secrets appear in Git-tracked files or `apps/` client build artifacts. |
| **SEC-02** | Startup Fail-Fast | Backend exits non-zero at startup if any mandatory **backend-only secret** (`SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`) is missing/invalid, or if any **public/configuration value** (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `LIVEKIT_URL`, JWT verification config, `NODE_ENV`, `PORT`, `CORS_ORIGINS`) is missing or fails format validation. |
| **SEC-03** | Guard Pipeline & Fail-Closed | `401` on invalid/expired/missing-`iat`/revoked JWT; `403` on suspended/banned/unauthorized role; `503` when status/revocation DB is unavailable. |
| **SEC-04** | RBAC & Anti-Escalation | 100% of `/api/v1/admin/*` endpoints pass negative role-matrix tests; last active `super_admin` cannot be removed/banned. |
| **SEC-05** | RLS & Audit Integrity | Automated DB tests confirm `anon`/`authenticated` cannot query `direct_messages`/`audit_logs`, and `UPDATE`/`DELETE` on `audit_logs` fail for backend app role. |
| **SEC-06** | Rate Limit & Headers | Burst requests trigger `429 RATE_LIMIT_EXCEEDED`; security headers (`CSP`, `X-Content-Type-Options`, `HSTS`) present on production HTTP responses. |
