# PLAYSPACE Authentication and Authorization Boundaries

> **Status:** Planned Security Architecture (Phase 0, Task 0.9)
> **Note:** This is a design document only. No application code, guards, DTOs, SQL migrations, or Supabase configuration changes have been implemented.
> **Legend:**
> - **[Approved]**: Decisions already established in Tasks 0.1–0.8.
> - **[Recommended]**: Proposed security design recommendations for review.
> - **[Open Technical Detail]**: Decisions requiring implementation-stage validation or future product confirmation.

---

## Purpose and Scope

This document defines the authentication and authorization boundaries across PLAYSPACE:
- **Flutter User App** (`apps/user_app/`): Android primary, Web secondary.
- **React Admin Control Center** (`apps/admin_web/`): Web-based administrative portal.
- **NestJS Backend** (`backend/`): Modular monolith (REST `/api/v1` and WebSocket Gateways).
- **Supabase Auth & Supabase PostgreSQL** (`database/`): Identity provider, JWT issuer, and database with Row Level Security (RLS).
- **LiveKit Cloud**: WebRTC voice media server authorized via backend-issued short-lived tokens.

---

## A. Authentication Architecture **[Approved & Recommended]**

### 1. Component Responsibilities
- **Supabase Auth**: Sole source of truth for user credentials (password hashing, email verification, OAuth if enabled, password recovery) and signed JWT issuance (`auth.users`) **[Approved]**.
- **NestJS Backend**: Verifies Supabase JWTs on every protected REST request and WebSocket connection, enforces `users.status` (`active`, `suspended`, `banned`), resolves RBAC roles from PostgreSQL (`user_roles`), and issues short-lived LiveKit voice tokens **[Approved]**.
- **Flutter User App**: Authenticates users directly against Supabase Auth, stores tokens securely per platform, calls `POST /api/v1/auth/sync` to initialize/fetch the application `users` profile, and sends the Supabase JWT on all NestJS REST and WebSocket connections **[Approved]**.
- **React Admin Control Center**: Authenticates administrators against Supabase Auth, sends the JWT to `/api/v1/admin/*` endpoints, and relies on NestJS `RolesGuard` for all authorization (UI role hiding is UX-only) **[Approved]**.
- **Admin Provisioning & MFA** **[Recommended]**: Public users can **never** self-register as administrators (`/api/v1/auth/sync` only creates a standard `player` profile). Administrative accounts must be provisioned or invited through an authorized `Super Admin` / backend process (`user_roles`). MFA (via Supabase Auth MFA, without introducing a separate identity provider) is recommended as mandatory for privileged administrators, particularly `Super Admin`—distinguishing **MFA enrollment** from **active-session MFA verification** (`aal2` assurance level).

### 2. Trust Boundaries
- **Untrusted Zone**: Flutter User App, React Admin Control Center, and public internet traffic. Only `SUPABASE_URL`, `SUPABASE_ANON_KEY`, public API/WS URLs, and `LIVEKIT_URL` may exist in clients **[Approved]**.
- **Trusted Backend Zone**: NestJS backend holding `SUPABASE_SERVICE_ROLE_KEY` and `LIVEKIT_API_SECRET` in server-only environment variables **[Approved]**.
- **Identity & Data Zone**: Supabase Auth and Supabase PostgreSQL.

---

## B. Registration and Account Lifecycle **[Approved & Recommended]**

1. **Registration & Email Verification**: User registers via Supabase Auth (`auth.users`). Depending on the Supabase project's email-confirmation setting (**[Open Technical Detail]**), Supabase may require email confirmation before issuing a session or may issue a session before confirmation. Do **not** assume `email_verified` is a standard Supabase JWT claim; Supabase Auth exposes `email_confirmed_at` on the user record. **Successful authentication is distinct from feature permission**: NestJS verifies `email_confirmed_at` server-side (via Supabase Auth Admin lookup or trusted `auth.users` check—never trusting client-submitted flags or user-editable `user_metadata`). **Profile Creation Rule**: `POST /api/v1/auth/sync` is the **sole profile-initialization endpoint** and **waits until email confirmation** (`email_confirmed_at` is non-null) before creating `users` and `user_preferences` rows; unconfirmed requests are rejected (`403 EMAIL_NOT_VERIFIED`), preventing access to rooms, DMs, and social interactions until verified **[Recommended & Open Technical Detail]**.
2. **Login & Session Initialization (Bootstrap Authorization Flow)**: Client signs in via Supabase Auth, receives an access JWT + refresh token, and calls `POST /api/v1/auth/sync`. Because a first-time user does not yet have a `users` row, `POST /api/v1/auth/sync` uses a **narrowly scoped bootstrap authorization flow**:
   - First, `JwtAuthGuard` verifies the Supabase JWT (`401` on failure).
   - Next, NestJS verifies `email_confirmed_at` server-side (`403 EMAIL_NOT_VERIFIED` if unconfirmed; no profile created).
   - If no `users` row exists yet, `AccountStatusGuard` does **not** fail for missing profile; instead, `/auth/sync` idempotently creates `users` (`status = 'active'`), `user_preferences`, and assigns the default `player` role (public sync can never assign administrative roles).
   - If a `users` row *already* exists, `/auth/sync` enforces `users.status === 'active'` and `deleted_at IS NULL` (`403` if suspended/banned/deleted) and returns the profile.
   - `GET /api/v1/users/me` is **strictly read-only** (never creates a profile) and runs the full `JwtAuthGuard → AccountStatusGuard → RolesGuard` pipeline **[Approved & Recommended]**.
3. **Logout**: Client-side Supabase sign-out alone does **not** automatically notify NestJS. Before (or during) local Supabase sign-out, Flutter and React Admin send `POST /api/v1/auth/logout` (identifying the current session as defined in Section C) so NestJS terminates only that session's WebSocket connection(s); if NestJS is unreachable, the client still completes local sign-out and stale backend sockets expire via heartbeat timeout or JWT expiry **[Recommended]**.
4. **Password Reset & Recovery**: Handled exclusively via Supabase Auth recovery flows; NestJS never stores or resets passwords **[Approved]**.
5. **Account Suspension, Deactivation & Deletion**:
   - *Temporary Suspension (`Moderator`)*: `Moderator` may issue **only temporary suspensions** (`users.status = 'suspended'` with `suspended_until`), log to `audit_logs`, trigger forced revocation (disconnecting active WebSockets via `system:force_disconnect`), and remove active LiveKit participants **[Approved]**.
   - *Permanent Ban (`User Admin` / `Super Admin`)*: `User Admin` or `Super Admin` (within their authorized scope) may issue permanent bans (`users.status = 'banned'`), log to `audit_logs`, trigger forced revocation, and remove active LiveKit participants **[Approved]**.
   - *Administrative Role Changes (`Super Admin`)*: Only `Super Admin` may assign or revoke administrative roles in `user_roles` **[Approved]**.
   - *Account-Compromise Revocation*: Executed only by an explicitly authorized backend security process (e.g., `Super Admin` / `User Admin` security incident action or trusted internal compromise-detection workflow) **[Approved & Recommended]**.
   - *Account Deletion*: `users.id → auth.users(id)` uses `ON DELETE RESTRICT`. NestJS executes a soft-delete and profile-anonymization workflow (`users.deleted_at` set, PII scrubbed, Supabase Auth login disabled) while preserving `users.id` for `audit_logs` and `moderation_reports` **[Approved]**.
6. **Reauthentication, MFA Assurance (`aal2`) & Admin Recovery** **[Recommended / Open Technical Detail]**: High-risk administrative operations (`Super Admin` role assignments, critical platform-wide settings, permanent bans, sensitive audit exports) and user account deletion should require:
   - **Verified MFA (`aal2`)**: Checking that the current session has completed MFA verification (`aal === 'aal2'`, not merely that an MFA factor is enrolled).
   - **Recent Authentication**: Do **not** assume `auth_time` exists in every Supabase JWT, and do **not** treat JWT `iat` (token issuance time, which updates on silent refresh) as proof of recent user authentication. Sensitive operations must require a **verified fresh authentication or MFA step-up challenge**; the exact Supabase Auth verification mechanism remains an **[Open Technical Detail]** to be validated during Phase 1.
   - `Super Admin` account recovery and emergency ("break-glass") access procedures—using offline-stored recovery credentials, MFA, and mandatory `audit_logs` recording—must be documented and approved before production launch.

---

## C. JWT and Session Security **[Approved & Recommended]**

Aligned strictly with Task 0.8 (`api-realtime-contracts.md` Section C):

- **Access-Token Validation**: NestJS `JwtAuthGuard` validates `Authorization: Bearer <token>` (REST) and handshake `auth` token (WebSockets):
  - **Issuer (`iss`)**: Must match the configured Supabase Auth issuer URL for the project **[Approved]**.
  - **Audience (`aud`)**: Must match the expected Supabase audience claim (e.g., `authenticated`) **[Approved]**.
  - **Temporal Claims (`exp`, `nbf`, `iat`)**: Strictly reject expired (`exp`) or not-yet-valid (`nbf`) tokens with minimal clock-skew tolerance. Every protected REST request and WebSocket handshake/reconnection subject to the `tokens_valid_after` revocation check **must also carry a valid, numeric JWT `iat` claim**; missing, malformed, or non-numeric `iat` values are rejected (`401 INVALID_TOKEN` / handshake rejection) **[Approved & Recommended]**.
  - **Permitted Signing Algorithms**: Enforce an explicit allowlist matching the Supabase project's signing configuration (never `none`; exact algorithm verified in Phase 1 **[Open Technical Detail]**) **[Approved]**.
  - **JWKS Retrieval, Caching & Rotation**: Cache Supabase JWKS keys with bounded TTL; on unknown `kid`, trigger a rate-limited/coalesced JWKS refresh before rejecting **[Approved]**.
- **Token Refresh**: Clients refresh expired access tokens via Supabase Auth refresh tokens and reconnect WebSockets with the new JWT **[Approved]**.
- **Session Revocation, Expiration & Logout Scopes** **[Approved & Recommended]**:
  - *Supabase SDK Defaults*: The Supabase **JavaScript/React SDK defaults to `global` sign-out**, whereas the **Dart/Flutter SDK defaults to `local` sign-out**.
  - *Intended PLAYSPACE Logout & Revocation Scopes*:
    1. **Local Client Logout (Ordinary Logout — Both Apps)**: Both Flutter and React Admin explicitly pass single-session (`local`) scope to Supabase sign-out so other devices stay logged in, and call `POST /api/v1/auth/logout` so NestJS terminates **only the current session's** WebSocket connection(s).
       - *Preferred Session Identification (`session_id`)*: Prefer a verified Supabase `session_id` claim in the access JWT whenever available and validated against the target Supabase project in Phase 1 (**[Open Technical Detail]**).
       - *Fallback `clientSessionId` Server-Side Lifecycle & Reuse Rules*: When `session_id` is unavailable, clients may use a fallback `clientSessionId` subject to strict lifecycle controls:
         - **Verified `session_id` vs. Fallback Guarantees**: A verified Supabase `session_id` claim, when available and validated in Phase 1, is the preferred authentication-session identifier and reliably distinguishes separate Supabase authentication sessions of the same user. Without a verified `session_id`, `clientSessionId` is **only a cooperative session-binding mechanism**; NestJS **cannot reliably identify or reject reuse from another Supabase authentication session belonging to the same user when the only evidence is the same `userId` and a client-generated `clientSessionId`**.
         - **Client Generation & Protection**: Client generates a cryptographically secure, high-entropy identifier (CSPRNG, e.g., 128-bit UUIDv4) per authentication session, protects it locally (Android Keystore / protected memory), and keeps it stable for that session's lifetime.
         - **JWT-First Verification & Active Socket vs. Durable Binding Storage**: NestJS verifies the Supabase JWT first (`JwtAuthGuard`) before accepting `clientSessionId`.
           - *In-Memory Socket Registry*: Tracks active `socketId → { userId, sessionKey }` mappings within a running NestJS instance; it does **not** provide durable session history or cross-instance coordination.
           - *Durable Session-Binding / Tombstone Storage*: Required (e.g., in PostgreSQL; exact schema **[Open Technical Detail]**) if session bindings or revocation tombstones `(userId, clientSessionId, status, boundAt, revokedAt, expiresAt)` must survive process restarts. Bindings are established **prior to logout** via authenticated REST session registration (e.g., `POST /api/v1/auth/sync` or session-registration endpoint) and/or authenticated WebSocket handshake.
         - **Strict Validation on Logout**: `POST /api/v1/auth/logout` authenticates the caller's JWT and validates an **already-established, active** `(caller.userId, clientSessionId)` binding—**never** creating a new binding merely because a caller supplied an identifier on logout. Only WebSocket connections bound to that exact verified `(userId, clientSessionId)` binding are closed.
         - **Reuse, Tombstone & Conflicting Binding Rules**:
           1. *Legitimate Reconnect (Same Binding)*: Allowed **only** when the caller's JWT matches `userId` and an active, non-expired, non-revoked `(userId, clientSessionId)` binding already exists; NestJS attaches the reconnecting `socketId` to that existing binding.
           2. *Duplicate / Concurrent Registrations*: Idempotent if the same active `(userId, clientSessionId)` is registered concurrently (e.g., `/auth/sync` + WS handshake), **provided** it is not tombstoned/revoked and has no conflicting binding parameters.
           3. *Conflicting Bindings, Invalid Lifecycle & Revoked/Tombstoned Reuse*: Rejected (`403 INVALID_SESSION_BINDING`). Upon local logout, global sign-out, forced revocation, or expiration, NestJS marks/retains a **tombstone / revocation record** (when durable storage is used) rather than deleting it immediately, preventing replay or re-binding until at least the session/JWT expiration window elapses. Conflicting registrations against an active or tombstoned binding and invalid lifecycle operations (e.g., logout without a pre-established binding) are rejected. *(Again, this does not detect another Supabase session of the same user if the client supplies an unused identifier without a verified `session_id`.)*
           4. *Reuse by Another User*: Rejected (`403 INVALID_SESSION_BINDING`); bindings are strictly namespaced by `userId`, so User B can never bind or disconnect User A's sockets.
         - **Compromised Identifier & Unreachable-Backend Cleanup**: If a `clientSessionId` is exposed or suspected compromised, immediately mark it `'revoked'` in the tombstone store (via logout or global revocation) so the client must re-authenticate with a new session and fresh CSPRNG `clientSessionId`. If `POST /api/v1/auth/logout` cannot reach NestJS during local logout, the client still clears local tokens and its local `clientSessionId` immediately; the orphaned server-side binding and stale sockets expire automatically via binding `expiresAt` and WebSocket heartbeat timeout.
         - **Honest Security Limitation**: A client-generated `clientSessionId` is a **cooperative session-binding mechanism, not an independently trusted identity claim or cryptographic proof of a distinct Supabase session**. Verified `session_id` remains the preferred path when available; without it, NestJS enforces binding integrity (rejecting conflicting bindings, tombstoned identifiers, cross-user attempts, and invalid lifecycle operations) without claiming reliable separation across separate Supabase sessions of the same user (**[Open Technical Detail]**).
    2. **Global User Sign-Out ("Sign out of all devices")**:
       - *Durable State, Worker Leasing & Fencing* **[Recommended & Open Technical Detail]**: Persist durable revocation-operation state per user in PostgreSQL (`revocation_in_progress`, `revocation_operation_id`, `revocation_stage` in `['pending_ws', 'pending_supabase', 'supabase_revoked', 'completed']`, `worker_id`, `lease_fencing_token`, `lease_expires_at`, `revocation_started_at`, `revocation_attempts`, `last_error`, `last_attempt_at`, `tokens_valid_after`).
         - **Per-User Lock & Coalescing**: Global sign-out / forced-revocation acquires `SELECT ... FOR UPDATE` on the user's revocation record before mutating state; concurrent requests for the same `userId` coalesce onto the active `revocation_operation_id`.
         - **Worker Claiming, Fencing Tokens & Stale-Worker Protection**: Background recovery workers atomically claim incomplete operations (`revocation_in_progress = true AND (lease_expires_at IS NULL OR lease_expires_at < now())`), **incrementing a monotonically increasing `lease_fencing_token` (or generating a unique lease-generation token) on every lease acquisition**. If a worker crashes and restarts—even if it reuses the same `worker_id`—a new lease receives a strictly newer `lease_fencing_token`. Every stage transition (`pending_ws` → `pending_supabase` → `supabase_revoked` → `completed`) atomically verifies **`WHERE revocation_operation_id = :opId AND worker_id = :workerId AND lease_fencing_token = :fencingToken AND lease_expires_at > now()`**. If `0` rows match, the stale worker must abort immediately without overwriting newer durable state or clearing `revocation_in_progress`. External calls (Supabase Auth Admin revocation, LiveKit eviction) initiated by a worker whose lease later expires must be **idempotent**, and stale external responses must never overwrite newer durable state. Every failed retry increments `revocation_attempts` and records `last_error` and `last_attempt_at`.
       - *Race-Safe Execution Sequence* (distributed across PostgreSQL and Supabase Auth—**not atomic**; eliminates the mid-revocation token-refresh race):
         1. **Stage 1 — Persist `revocation_in_progress = true`** (`revocation_stage = 'pending_ws'`) under `SELECT ... FOR UPDATE` in PostgreSQL (`POST /api/v1/auth/logout-all`) **before** calling Supabase Auth. If PostgreSQL is unavailable, fail closed (`503 SERVICE_UNAVAILABLE`) and abort. While `revocation_in_progress = true`, NestJS **fails closed** on all protected REST requests and WebSocket handshakes/reconnections (`401 TOKEN_REVOKED`).
         2. **Stage 2 — Terminate all active WebSocket connections** for `userId` (`system:force_disconnect` + close all sockets and tombstone session bindings), then advance `revocation_stage = 'pending_supabase'`.
         3. **Stage 3 — Revoke all Supabase refresh tokens** via Supabase **`global` scope** sign-out or trusted backend Auth Admin revocation, then durably record `revocation_stage = 'supabase_revoked'` in PostgreSQL.
         4. **Stage 4 — Finalize (`tokens_valid_after` + clear flag)**: **Only when `revocation_stage = 'supabase_revoked'`** (never prematurely), atomically advance `tokens_valid_after` to the current UTC timestamp, set `revocation_stage = 'completed'`, and set `revocation_in_progress = false`. Every JWT issued before or during Stages 1–3 now satisfies `iat <= tokens_valid_after_epoch`.
       - **Partial-Failure & Durable Background Recovery**:
         - *Stage 1 fails (PostgreSQL unavailable)*: Fails closed (`503`); nothing modified; client retries `POST /api/v1/auth/logout-all`.
         - *Stage 2 (WebSocket termination & multi-instance recovery)*:
           - **Single-Instance Initial Design (Redis Deferred)**: Active WebSocket sockets are tracked in NestJS's in-memory socket registry (`socketId → { userId, sessionKey }`). If Stage 2 fails on a live instance, keep `revocation_in_progress = true` (`revocation_stage = 'pending_ws'`) and retry closing sockets. If the single NestJS process crashes or restarts, **all pre-restart in-memory sockets are closed automatically by OS/process termination**; durable revocation-operation state in PostgreSQL survives the restart, and on startup the recovery worker tombstones/invalidates any durably persisted session bindings (if durable binding storage is enabled) and safely advances `'pending_ws'` → `'pending_supabase'`.
           - **Future Multi-Instance Deployment**: An in-memory registry alone **does not** provide cross-instance socket tracking or recovery. Reliable multi-instance Stage 2 eviction will require introducing a shared coordination layer—such as a **durable socket/presence registry** paired with **distributed pub/sub messaging** (e.g., Redis when scaling justifies ending Redis deferral **[Open Technical Detail]**) to broadcast evictions and confirm all instances closed the user's sockets. If that distributed registry/messaging layer is unavailable during Stage 2, keep `revocation_in_progress = true` (`pending_ws`), fail closed on handshakes and commands, and retry until cross-instance eviction succeeds or instance leases expire.
         - *Stage 3 (Supabase refresh-token revocation) fails*: Keep `revocation_in_progress = true` and `revocation_stage = 'pending_supabase'`. The leased background recovery worker retries Stage 3 idempotently with backoff without requiring the original client to stay connected.
         - *Stage 4 fails or NestJS restarts after Stage 3 (`revocation_stage = 'supabase_revoked'`)*: Keep `revocation_in_progress = true`. Upon restart or lease expiry, the recovery worker detects `revocation_stage = 'supabase_revoked'` and idempotently finishes Stage 4 **without** restarting an unsafe new sequence.
         - *Client-only Supabase `global` sign-out when NestJS was unreachable*: Refresh tokens are revoked at Supabase, leaving a residual `exp` validity window on NestJS until `POST /api/v1/auth/logout-all` is retried and completes Stages 1–4.
       - **Client Response & Completion Guarantee**: Return `200 OK` (`auth_revocation_status: 'completed'`) **only** when all four stages succeed. If Stages 1–2 succeed but Stage 3/4 is queued for background recovery, return `202 Accepted` (`auth_revocation_status: 'pending'`, `operationId`) or retryable `503`.
    3. **Backend-Forced Revocation (Role-Scoped) & LiveKit Eviction Statuses**:
       - **Role Boundaries (Consistent with Section E)**:
         - **`Moderator`**: May initiate **only temporary suspensions** (`users.status = 'suspended'` with `suspended_until`), **never** permanent bans or arbitrary security-triggered forced logouts.
         - **`User Admin` / `Super Admin`**: Authorized to issue **permanent bans** (`users.status = 'banned'`) and administrative account-level revocations.
         - **Account-Compromise / Security-Triggered Revocation**: Executed only by a **separately authorized backend security process** (e.g., `Super Admin` / `User Admin` security incident action or trusted internal compromise-detection workflow)—never by an ordinary `Moderator`.
         - **Mandatory Auditing**: Every forced action enforces `RolesGuard` (and `aal2` MFA where required) and records **`actor_id` (or system security actor), `actor_role`, `reason`, `revocation_operation_id`, and `outcome`** (`auth_revocation_status` and `livekit_eviction_status`) in `audit_logs`.
       - **Execution & LiveKit Status Separation**: Executes the identical durable 4-stage sequence (`auth_revocation_status`: `'pending'` → `'completed'`), with LiveKit `removeParticipant` tracked via a **separate `livekit_eviction_status`** (`'not_applicable'`, `'pending'`, `'completed'`, `'exhausted_manual_intervention_required'`). LiveKit transient failures do **not** block advancing `tokens_valid_after` in Stage 4, **but full security cleanup is NOT reported as complete to administrators** while `livekit_eviction_status` is `'pending'` or `'exhausted_manual_intervention_required'`. If retries exhaust, an operational alert and `audit_logs` entry are raised for manual intervention. Clients see auth revocation status (`401`/`403` rejected); administrators see both `auth_revocation_status` and `livekit_eviction_status`.
  - *In-Flight Request & Mutation Synchronization Boundary* **[Recommended]**:
    - A simple final read of `revocation_in_progress = false` does **not** eliminate the race if global revocation starts concurrently before the mutation commits. Therefore:
      - **Canonical Per-User Lock (`FOR SHARE` vs. `FOR UPDATE`)**: Global revocation and protected state-changing requests **must synchronize using the exact same canonical per-user database row** (Phase 1 implementation may choose either `users` or a dedicated per-user revocation record, **but must never use two different unsynchronized rows for these competing locks** **[Open Technical Detail]**). Protected state-changing REST mutations and sensitive WebSocket command mutations (DMs, room joins/messages, friend/block actions, admin writes, `/voice-token`) must acquire **`SELECT ... FOR SHARE`** on that canonical per-user row **before** their final `revocation_in_progress = false AND status = 'active' AND deleted_at IS NULL AND iat > tokens_valid_after_epoch` check, holding that lock until `COMMIT` or `ROLLBACK`. Global revocation acquires **`SELECT ... FOR UPDATE`** on that **same** canonical row before setting `revocation_in_progress = true` (which conflicts with `FOR SHARE`), guaranteeing that any in-flight mutation either commits cleanly *before* revocation begins, or blocks and sees `revocation_in_progress = true` and rolls back (`401 TOKEN_REVOKED`).
      - **Deadlock-Free Lock Ordering**: Always follow a strict global lock hierarchy: lock the canonical per-user row (`FOR SHARE` or `FOR UPDATE`, sorted by `user_id ASC` if locking multiple users) **first**, before acquiring room/conversation/child locks (`dm_conversations`, `rooms`).
      - **Long-Running / Non-Cancellable Operations**: Operations involving external calls (e.g., LiveKit API, media upload) verify revocation before starting the external call and re-verify under `FOR SHARE` before committing local DB state; if external side effects occurred milliseconds before revocation, local state commit rolls back and external cleanup (`removeParticipant`) is triggered.
      - *Read-only requests* already past `JwtAuthGuard` within the sub-second transition window complete without mutating state.
  - *Revocation Timestamp Semantics & Boundary Conditions* **[Recommended & Open Technical Detail]**:
    - **Storage & Precision**: `tokens_valid_after` is stored in PostgreSQL as UTC `timestamptz` (or UTC epoch seconds) and compared at **UTC integer second** precision (`FLOOR(EXTRACT(EPOCH FROM tokens_valid_after))`) to match the standard JWT `iat` integer-seconds claim. Every protected request and WebSocket handshake/reconnection subject to revocation checks **must contain a valid, numeric `iat` claim** (missing, malformed, or invalid `iat` values are rejected with `401 INVALID_TOKEN`; `iat` is used strictly as a token-issuance comparison value—never as proof of recent user authentication).
    - **Inclusive Boundary (`iat <= tokens_valid_after_epoch`)**: Protected REST requests (`JwtAuthGuard` / revocation check), WebSocket initial handshakes, and WebSocket reconnections all reject any token where `revocation_in_progress = true` OR `iat <= tokens_valid_after_epoch`. Because `iat` has 1-second resolution, the inclusive `<=` comparison guarantees a token issued in the exact same second as revocation completion cannot slip through, though it intentionally rejects newly minted tokens within that same UTC second.
    - **Client Recovery**: Clients recover **only after** global revocation completes (`revocation_in_progress = false`) by re-authenticating via Supabase Auth in a subsequent UTC second (`iat > tokens_valid_after_epoch`, retrying after ≥ 1 second if a fresh sign-in fell inside the revocation second) before retrying REST calls or reconnecting WebSockets.
    - **Fail-Closed Rule**: If the authoritative revocation store (PostgreSQL) is unavailable, NestJS **fails closed** (`503 SERVICE_UNAVAILABLE` on REST; reject WebSocket handshake/reconnect) rather than accepting potentially revoked tokens. Exact storage column/table details remain an **[Open Technical Detail]** for Phase 1.
- **Client-Side Token Storage** **[Recommended & Open Technical Detail]**:
  - *Android (Flutter)*: Store refresh/access tokens in encrypted platform storage (`flutter_secure_storage` backed by Android Keystore).
  - *Web (Flutter Web & React Admin)*:
    - **Memory-only access tokens**: Prevent persistent XSS token theft from `localStorage`/`sessionStorage`, but tokens are lost on page refresh unless paired with a silent refresh flow.
    - **Refresh-token handling & `HttpOnly`, `Secure`, `SameSite` cookies / BFF**: Storing refresh tokens in `HttpOnly`, `Secure`, `SameSite` cookies (via a Backend-for-Frontend proxy) protects them from XSS JavaScript access, but introduces CSRF considerations requiring `SameSite=Lax`/`Strict` plus origin/CSRF-token validation.
    - Finalizing the Web storage / BFF strategy remains an **[Open Technical Detail]** pending Phase 1 implementation.
- **Backend-Only Secrets**: Never expose `SUPABASE_SERVICE_ROLE_KEY` or `LIVEKIT_API_SECRET` to clients **[Approved]**.

---

## D. Authorization Architecture **[Approved & Recommended]**

- **Authentication vs. Authorization**: Authentication proves *who* the caller is (`JwtAuthGuard`); authorization determines *what* they may do (`AccountStatusGuard`, `RolesGuard`, and resource-level ownership/membership/block checks).
- **Default-Deny Principle**: Every endpoint and WebSocket command is denied by default unless explicitly permitted by guard and domain checks **[Recommended]**.
- **Guard Execution Order** **[Approved]**:
  1. `JwtAuthGuard` (validates JWT signature, `iss`, `aud`, `exp`, `nbf`) → `401 Unauthorized` on failure.
  2. `AccountStatusGuard` (verifies `users.status === 'active'` and `users.deleted_at IS NULL`) → `403 Forbidden` (`ACCOUNT_SUSPENDED` / `ACCOUNT_BANNED`).
  3. `RolesGuard` (checks `user_roles` against required RBAC roles, plus `aal2` MFA verification for privileged admin operations) → `403 Forbidden`.
  4. **Service-Layer Resource Authorization**: Ownership (`sender_id`, `host_id`), membership (`room_members`, `dm_conversation_participants`), and bidirectional `user_blocks` checks.
- **Account-Status Performance, Caching & Failure Behavior** **[Recommended & Open Technical Detail]**:
  - `users.status` in PostgreSQL is the authoritative source of truth.
  - While **Redis remains deferred** **[Approved]**, single-instance NestJS may optionally use a short-lived, bounded in-memory status cache to reduce DB reads—provided it is **immediately invalidated** upon suspension, ban, account deletion, or restoration, and paired with immediate WebSocket eviction (`system:force_disconnect`). Exact cache TTL vs. direct DB lookup tuning is an **[Open Technical Detail]**.
  - **Fail-Closed Rule**: If PostgreSQL is unavailable during a status check, NestJS must **fail closed** (`503 SERVICE_UNAVAILABLE`) and never grant protected access without verifying account status.
- **Temporary Suspension Expiry & Safe Restoration** **[Recommended]**:
  - Do **not** silently mutate `users.status` inside a normal read-path authorization guard. Instead, restore expired temporary suspensions via a **dedicated transactional lifecycle operation or trusted background job** (`status = 'suspended' AND suspended_until <= now() AND deleted_at IS NULL` → `'active'`).
  - Restoration must be concurrency-safe, preserve the original suspension in `audit_logs`, and **never** accidentally grant access to a `banned` or soft-deleted (`deleted_at IS NOT NULL`) account. `AccountStatusGuard` always checks the final `users.status` and `deleted_at` state before granting access.
- **Privilege Escalation Prevention**: Clients can never self-assign `user_roles` or modify `users.status`; only `Super Admin` assigns admin roles via backend-enforced endpoints **[Approved]**.
- **REST & WebSocket Enforcement**: Both REST controllers and WebSocket gateways enforce all four layers (handshake, channel subscription, every sensitive command, and pre-delivery event filtering) **[Approved]**.
- **Background Operations**: Scheduled or internal background jobs (e.g., expired suspension lifting, durable global-revocation recovery workers for incomplete `revocation_in_progress` operations, LiveKit eviction retries, and orphaned `in_progress` game session cleanup) run strictly in trusted backend context and record `audit_logs` where administrative state changes occur **[Recommended]**.

---

## E. User Roles and Boundaries **[Approved]**

| Role | Scope & Boundaries |
| :--- | :--- |
| **Regular User (`player`)** | Manage own profile/preferences, social relationships, join/leave rooms, chat, DMs, play games, report abuse. Cannot access `/api/v1/admin/*`. |
| **Room Host** | Room-scoped only (`rooms.host_id` + active `room_members.role = 'host'`): start game sessions, manage room settings, transfer host. **Grants zero platform-wide administrative privileges.** |
| **Moderator** | Review `moderation_reports`, inspect case-scoped reported chat/DM context, mute/kick from rooms, issue temporary suspensions. Cannot issue permanent bans, toggle games, or assign roles. |
| **User Admin / Game Admin / Technical Admin / Analyst** | Scoped administrative roles per `system-architecture.md` Section 9 (detailed endpoint-level mapping finalized in **Task 0.10**). |
| **Super Admin** | Full platform governance, critical platform-wide settings, and exclusive authority to assign/revoke administrative roles in `user_roles`. |

---

## F. Supabase Security Integration **[Approved & Open Technical Detail]**

- **Identity Linkage**: `users.id` (UUID PK) references `auth.users(id) ON DELETE RESTRICT`; no passwords are stored in application tables **[Approved]**.
- **JWT Propagation**: Clients send Supabase JWTs to NestJS; NestJS verifies them before processing any request **[Approved]**.
- **Three Database Access Patterns** **[Approved & Open Technical Detail]**:
  1. **Direct Client Access (if explicitly permitted)**: Client calls using `SUPABASE_ANON_KEY` + user JWT, strictly governed by PostgreSQL RLS (e.g., direct reads of own non-sensitive profile/preferences if enabled; prohibited for `direct_messages`, `audit_logs`, and admin tables).
  2. **NestJS User-Scoped Database Access**: NestJS passes the caller's verified Supabase JWT to a user-scoped database client so PostgreSQL RLS enforces row-level isolation.
  3. **Trusted Backend Operations (Service-Role PostgREST vs. Transactional PostgreSQL)**:
     - *Service-Role PostgREST*: NestJS uses `SUPABASE_SERVICE_ROLE_KEY` for privileged backend queries/writes that do not require raw SQL locking (e.g., `audit_logs` insertion, case-scoped moderation reads, DM content masking).
     - *Direct PostgreSQL Connection / Controlled RPCs*: `SUPABASE_SERVICE_ROLE_KEY` via PostgREST does **not** itself provide arbitrary SQL execution, row locking, advisory locks, or multi-step atomic transactions. Operations requiring `SELECT ... FOR UPDATE` (room capacity), `pg_advisory_xact_lock` (block/DM concurrency), or multi-step atomic transactions (friend acceptance, DM creation, host transfer, suspension restoration) must execute over a **direct backend PostgreSQL connection** (server-only DB pool) or **controlled database RPC functions** with execution revoked from `anon`/`authenticated` and granted strictly to the backend role.
- **Mandatory Security Rules** **[Approved & Recommended]**:
  - `SUPABASE_SERVICE_ROLE_KEY` **bypasses RLS** and must remain exclusively on the NestJS backend.
  - RLS is defense-in-depth across **all applicable application tables** in `schema-design.md`, **not** a replacement for application authorization (and backend-only tables such as `audit_logs` and `suspicious_activity_flags` deny direct client access entirely).
  - NestJS authorization (`JwtAuthGuard`, `AccountStatusGuard`, `RolesGuard`, membership/block checks) remains mandatory for all endpoints, and any service-role or direct-PostgreSQL repository must enforce equivalent application-level authorization.
  - The exact per-repository split across user-scoped JWT, service-role PostgREST, and direct PostgreSQL / RPC access remains an **[Open Technical Detail]**.

---

## G. Special Authorization Scenarios **[Approved & Recommended]**

- **Suspended / Deleted Accounts**: Rejected at `AccountStatusGuard` (`403`), disconnected from WebSockets (`system:force_disconnect`), and blocked from new LiveKit tokens.
- **Blocked Users**: Bidirectional `user_blocks` checked before friend requests, DM conversation creation/sending, room invitations, notifications, and DM/typing WebSocket events.
- **Private Rooms & Membership**: `rooms` visibility (`public`, `friends`, `private`) and active `room_members` (`left_at IS NULL`) verified before REST/WS access; unauthorized probes return `404` to prevent resource-existence disclosure.
- **Direct Messages**: Both `dm_conversation_participants` verified; `content` masked on `deleted_for_everyone_at`; `dm_message_deletions` restricted to participant `user_id` via backend + DB trigger.
- **Game-Session Access**: Only active `room_members` can send `game:input`; only the room host can start a session via `POST /api/v1/rooms/:id/games/sessions`.
- **Voice Admission & LiveKit**: `/voice-token` requires active `room_members` + `users.status = 'active'`. On ban/suspension, NestJS stops issuing tokens and calls `removeParticipant`; unused token exposure is bounded by short TTL and Phase 1 LiveKit admission/webhook verification **[Open Technical Detail]**.
- **Moderation Access to Reported DMs**: Requires authorized role + active `moderation_reports` case + bounded context + mandatory `audit_logs` entry; no unrestricted DM browsing.
- **Admin Actions & Audit Logs**: Backend-only `audit_logs` insertion; `UPDATE`/`DELETE` revoked for client/backend roles.
- **WS Reconnection After Expiry/Revocation**: Reconnect requires a fresh valid JWT (`revocation_in_progress = false` and `iat > tokens_valid_after_epoch`), passing `AccountStatusGuard` (fail-closed on DB unavailability), and re-verifying channel memberships.

---

## H. Security Threats and Mitigations **[Recommended]**

| Threat | Mitigation |
| :--- | :--- |
| **Broken Access Control & IDOR** | Default-deny guards + service-layer ownership/membership checks on every ID parameter; `404` non-leakage for private resources. |
| **Privilege Escalation** | No client writes to `user_roles` or `users.status`; only `Super Admin` assigns admin roles; `RolesGuard` enforced server-side. |
| **Token Theft & Replay** | HTTPS/WSS only, short-lived LiveKit tokens, encrypted Android Keystore storage, short JWT `exp`. |
| **Session Fixation** | Stateless signed Supabase JWTs issued per authentication; new tokens issued on login/refresh. |
| **Brute-Force & Credential Stuffing** | Delegated to Supabase Auth rate limits/lockouts + NestJS REST rate limiting on `/auth/sync` and login-adjacent routes. |
| **Unauthorized WebSocket Access** | Handshake JWT + `AccountStatusGuard` + per-channel subscription check + per-command re-validation + immediate eviction on revocation. |
| **Account Takeover** | Email verification, Supabase Auth password recovery, optional reauthentication for sensitive actions, and `audit_logs` alerting. |
| **Insecure Client Storage** | Android Keystore (`flutter_secure_storage`); no `SUPABASE_SERVICE_ROLE_KEY` or `LIVEKIT_API_SECRET` in client builds. |

---

## I. Authentication and Authorization Flows

### 1. Registration and Email Verification
1. User signs up in Flutter User App via Supabase Auth.
2. Depending on Supabase project confirmation policy (**[Open Technical Detail]**), user confirms email before or after session issuance.
3. Client calls `POST /api/v1/auth/sync` with Bearer JWT; NestJS verifies JWT (`JwtAuthGuard`) and checks `email_confirmed_at` server-side (`403 EMAIL_NOT_VERIFIED` if unconfirmed; `users` + `user_preferences` created with `player` role only once confirmed).

```mermaid
flowchart TD
    U["Flutter User App"] -->|"1. Sign Up (Email / Password)"| SA["Supabase Auth"]
    SA -->|"2. Configured Email Policy (Open Technical Detail)"| POL{"Email Confirmation Required?"}
    POL -->|"Yes: Confirm First"| VER["User Confirms Email, Then Signs In"]
    POL -->|"No: Session Issued"| SES["Authenticated Session"]
    VER -->|"3. Access JWT + Refresh Token"| API["NestJS Backend (POST /api/v1/auth/sync)"]
    SES -->|"3. Access JWT + Refresh Token"| API
    API -->|"4. Server-Side Check of email_confirmed_at (Bootstrap Flow)"| CHK{"email_confirmed_at Present?"}
    CHK -->|"No"| LIM["403 EMAIL_NOT_VERIFIED (No Profile Created; Rooms/DMs/Social Blocked)"]
    CHK -->|"Yes"| DB["Idempotently Create/Load users (player) + user_preferences"]
```

### 2. Login and Authenticated API Access
1. Client logs in via Supabase Auth and receives signed JWT + refresh token.
2. Protected REST calls pass sequentially through `JwtAuthGuard` (signature, `iss`, `aud`, `exp`, `nbf`, revocation check) → `AccountStatusGuard` (`users.status = 'active'`, `deleted_at IS NULL`) → `RolesGuard` (`user_roles`, plus `aal2` MFA for privileged admin actions) → service-layer ownership/membership/block checks (with `SELECT ... FOR SHARE` on user revocation row for mutations).

```mermaid
flowchart TD
    C["Flutter / React Client"] -->|"1. Login"| SA["Supabase Auth"]
    SA -->|"2. Signed JWT"| C
    C -->|"3. Request + Bearer JWT"| G1["JwtAuthGuard + Revocation Check"]
    G1 -->|"Valid & Not Revoked"| G2["AccountStatusGuard"]
    G2 -->|"status = active"| G3["RolesGuard + Resource & Lock Check"]
    G3 -->|"Authorized"| S["NestJS Service + PostgreSQL"]
    G1 -->|"Invalid / Expired / Revoked"| E401["401 Unauthorized"]
    G2 -->|"Suspended / Banned"| E403["403 Forbidden"]
```

### 3. Token Refresh and WebSocket Reconnection
1. Expired JWT triggers `401 TOKEN_EXPIRED` (REST) or WebSocket handshake/command rejection.
2. Client refreshes access JWT via Supabase Auth refresh token.
3. Client retries REST call or reconnects WebSocket, passing full handshake validation (`revocation_in_progress = false`, `iat > tokens_valid_after_epoch`, `status = 'active'`), re-verifying channel memberships, and catching up missed messages via REST.

```mermaid
flowchart TD
    C["Client"] -->|"1. API / WS Call with Expired JWT"| API["NestJS Backend"]
    API -->|"2. 401 TOKEN_EXPIRED / WS Reject"| C
    C -->|"3. Refresh Token Request"| SA["Supabase Auth"]
    SA -->|"4. New Access JWT"| C
    C -->|"5. Retry API or Reconnect WS + Re-verify Membership"| API
```

### 4. Ordinary Single-Session Logout
1. Client calls `POST /api/v1/auth/logout` with its verified JWT (and `session_id` or pre-established `clientSessionId`).
2. NestJS verifies the existing session binding (`403 INVALID_SESSION_BINDING` if unknown/mismatched/tombstoned), closes only sockets bound to that session, and tombstones `clientSessionId`.
3. Client executes Supabase `local`-scope sign-out and clears local tokens (proceeding locally even if NestJS is unreachable).

```mermaid
flowchart TD
    C["Client (Single Device)"] -->|"1. POST /api/v1/auth/logout (JWT + sessionKey)"| API["NestJS Auth Service"]
    API -->|"2. Validate Pre-Established Binding"| CHK{"Valid Binding for userId?"}
    CHK -->|"No"| E403["403 INVALID_SESSION_BINDING (No Sockets Closed)"]
    CHK -->|"Yes"| WS["3. Close Only Matching Sockets & Tombstone Binding"]
    WS -->|"4. 200 OK"| C
    C -->|"5. Supabase local Sign-Out & Clear Local Storage"| SA["Supabase Auth (Current Device Only)"]
```

### 5. Global User Sign-Out ("Sign out of all devices")
1. Client initiates `POST /api/v1/auth/logout-all`; **NestJS** owns and executes the durable four-stage revocation workflow, acquiring `SELECT ... FOR UPDATE` on the canonical per-user row and persisting `revocation_in_progress = true` (`pending_ws`).
2. **NestJS** closes all active WebSocket connections for `userId` (`system:force_disconnect`) and advances to `pending_supabase`.
3. **NestJS** performs the trusted Supabase refresh-token revocation (`global` scope / Admin API) → records `supabase_revoked` → advances `tokens_valid_after` and clears `revocation_in_progress = false` (and a NestJS background worker resumes any incomplete stage on restart/lease expiry).
4. *Unreachable-Backend Limitation*: A client-side Supabase `global` sign-out performed independently while NestJS is unreachable does **not** provide this completed backend revocation guarantee, leaving the documented residual access-token validity window until `exp` or until `POST /api/v1/auth/logout-all` succeeds.

```mermaid
flowchart TD
    C["Client"] -->|"1. POST /api/v1/auth/logout-all"| API["NestJS Auth Service (Workflow Owner)"]
    API -->|"2. FOR UPDATE: revocation_in_progress = true (pending_ws)"| DB["Supabase PostgreSQL"]
    API -->|"3. Close All User Sockets (pending_supabase)"| WS["NestJS WebSocket Gateway"]
    API -->|"4. NestJS Revokes All Refresh Tokens (Admin/Global)"| SA["Supabase Auth"]
    SA -->|"5. supabase_revoked -> NestJS/Worker Advances tokens_valid_after & Clears Flag"| DB
    API -->|"6. 200 completed (or 202 pending for Worker Recovery)"| C
```

### 6. Backend-Forced Revocation (Including LiveKit Eviction)
1. Authorized actor initiates an action strictly within role scope (`Moderator` → temporary suspension only; `User Admin` / `Super Admin` → permanent ban; authorized backend security process → account-compromise forced revocation; `RolesGuard` + `aal2` MFA where required).
2. NestJS acquires `SELECT ... FOR UPDATE`, persists `revocation_in_progress = true`, updates `users.status`, and records `actor_id`, `actor_role`, `reason`, `revocation_operation_id`, and `outcome` in `audit_logs`.
3. NestJS closes all user WebSockets (`system:force_disconnect`), revokes all Supabase refresh tokens, and invokes LiveKit `removeParticipant` (tracked independently via `livekit_eviction_status`: `'pending'` / `'completed'` / `'exhausted_manual_intervention_required'`).
4. Auth revocation completes (`tokens_valid_after` advanced); administrators see both `auth_revocation_status` and `livekit_eviction_status` (full cleanup is not reported complete until LiveKit eviction succeeds).

```mermaid
flowchart TD
    ADM["Role-Scoped Actor (Mod: Temp Suspend / Admin: Ban / Security: Compromise)"] -->|"1. Authorized Action"| API["NestJS Auth / Moderation / Admin Service"]
    API -->|"2. FOR UPDATE: revocation_in_progress = true + audit_logs (actor, reason, opId)"| DB["Supabase PostgreSQL"]
    API -->|"3. Emit system:force_disconnect & Close All Sockets"| WS["NestJS WebSocket Gateway"]
    API -->|"4. Revoke Refresh Tokens (Admin API)"| SA["Supabase Auth"]
    API -->|"5. LiveKit removeParticipant (Tracked Separately)"| LK["LiveKit Cloud"]
    SA -->|"6. supabase_revoked -> Advance tokens_valid_after & Clear Flag"| DB
    LK -->|"7. Update livekit_eviction_status & Audit Outcome"| DB
```

---

## J. Error Handling **[Approved & Recommended]**

Aligned with Task 0.8 (`api-realtime-contracts.md` Section B.3):
- **`401 Unauthorized`**: `UNAUTHORIZED`, `TOKEN_EXPIRED`, `TOKEN_REVOKED`, `INVALID_TOKEN` (missing, expired, revoked via `revocation_in_progress = true` or `iat <= tokens_valid_after_epoch`, malformed, wrong `iss`/`aud`, or unverifiable JWT).
- **`403 Forbidden`**: `FORBIDDEN_ACTION`, `EMAIL_NOT_VERIFIED`, `ACCOUNT_SUSPENDED`, `ACCOUNT_BANNED`, `USER_BLOCKED`, `DELETE_WINDOW_EXPIRED`, `INVALID_SESSION_BINDING` (applied consistently for unknown, unverified, conflicting, tombstoned/revoked, or cross-user `clientSessionId` attempts).
- **`404 Not Found`**: `RESOURCE_NOT_FOUND` (used instead of `403` for private rooms or DM conversations the caller does not belong to, preventing resource-existence disclosure).
- **`503 Service Unavailable`**: `SERVICE_UNAVAILABLE` (fail-closed response when authoritative PostgreSQL account-status or revocation checks are unavailable).
- **WebSocket Failures**: Reject unauthorized/revoked/fail-closed handshakes immediately; return `{ "ok": false, "error": { "code": "...", "message": "..." } }` on failed command ACKs; emit `system:force_disconnect` before closing sockets on suspension, ban, global sign-out, or forced logout.

---

## K. Planned Testing and Verification Requirements **[Recommended]**

> **Note:** Planned tests only—no application code or test suites exist yet.

1. Valid and invalid JWTs (malformed, tampered signature, `none` algorithm).
2. Expired (`exp`) and not-yet-valid (`nbf`) tokens.
3. Incorrect `iss` or `aud` claims.
4. Signing-key rotation (unknown `kid` triggering JWKS refresh).
5. Rejection of public admin registration (ensuring `/api/v1/auth/sync` only creates `player` accounts).
6. MFA enforcement for privileged administrators (distinguishing MFA enrollment from `aal2` verification in the current session, especially for `Super Admin`).
7. Local vs. global logout, pre-established `clientSessionId` cooperative binding lifecycle (same-session reconnect allowed; conflicting, tombstoned/revoked, cross-user, expired, compromised, and logout-created identifiers rejected with `403 INVALID_SESSION_BINDING`—without claiming detection across separate Supabase sessions of the same user without verified `session_id`), valid numeric `iat` enforcement (missing/malformed `iat` rejected), durable global-revocation recovery across NestJS restarts (`revocation_stage` state machine, worker leasing with monotonic `lease_fencing_token` stale-worker protection, Stage 2 restart/eviction recovery, concurrent coalescing, canonical per-user row `FOR SHARE`/`FOR UPDATE` in-flight mutation locking, `livekit_eviction_status` tracking), `iat <= tokens_valid_after_epoch` boundary (including same-second rejection and client recovery), and fail-closed `503`/WS rejection when PostgreSQL is unavailable.
8. Role removal during an active admin session (immediate rejection on next request).
9. Unauthorized role access across all 6 admin roles and `player`.
10. Cross-user resource access / IDOR attempts (private rooms, DMs, `dm_message_deletions`, preferences).
11. Concurrent suspension/ban alongside in-flight REST and WebSocket requests.
12. Suspended and banned account access across REST, WebSockets, and `/voice-token`.
13. Expired temporary suspension restoration (atomic transition, audit history preservation, never restoring `banned` or deleted accounts).
14. Account deletion and active WebSocket revocation + profile anonymization.
15. WebSocket authorization (handshake, subscription, command, mid-session revocation, reconnect).
16. Admin privilege boundaries (`Super Admin`-only role assignment; no client escalation), admin recovery, and privileged-operation reauthentication.
17. RLS testing with user-scoped JWT credentials vs. backend service-role credentials.
18. Token revocation / LiveKit participant removal and unused-token exposure behavior.

---

## L. Open Technical Decisions **[Open Technical Detail]**

1. **Exact Supabase JWT Signing Algorithm & Claims**: Confirm `iss`, `aud`, and permitted signing algorithm(s) against the target Supabase project in Phase 1.
2. **Email Verification Enforcement & Lookup Method**: Confirm whether unverified users are blocked at login or permitted limited onboarding, and finalize the server-side `email_confirmed_at` verification method.
3. **Web Token Storage Strategy**: Confirm memory-only access tokens vs. `HttpOnly`/`Secure`/`SameSite` cookie-backed BFF refresh handling for React Admin and Flutter Web (balancing XSS vs. CSRF).
4. **Recent Authentication, `aal2` MFA & Admin Recovery**: Finalize the verified fresh-authentication / MFA step-up challenge mechanism (without relying on `iat` or assuming `auth_time`) for privileged admin actions and account deletion, plus `Super Admin` emergency recovery procedures.
5. **Account-Status Cache & Revocation Mechanics**: Decide whether single-instance NestJS uses an optional bounded in-memory status cache (with immediate invalidation), finalize the canonical per-user lock row (`users` vs. dedicated revocation record) and durable Phase 1 schema/storage for `tokens_valid_after`, `revocation_in_progress`, `revocation_stage`, worker leasing (`worker_id`, `lease_fencing_token`, `lease_expires_at`), `livekit_eviction_status`, future multi-instance WebSocket eviction coordination (keeping Redis deferred initially), and verify Supabase JWT `session_id` claim availability vs. durable `clientSessionId` bindings/tombstones for session-scoped ordinary logout.
6. **User-Scoped JWT vs. Service-Role Split**: Finalize which NestJS repositories use caller-scoped JWTs vs. service-role access.
7. **LiveKit Admission Controls**: Verify LiveKit Cloud pre-admission / webhook controls for already-issued unused tokens on ban/suspension.

---

## References
- [README.md](file:///D:/PLAYSPACE/README.md)
- [phase-0-plan.md](file:///D:/PLAYSPACE/docs/phase-0-plan.md)
- [system-architecture.md](file:///D:/PLAYSPACE/docs/architecture/system-architecture.md)
- [development-standards.md](file:///D:/PLAYSPACE/docs/architecture/development-standards.md)
- [schema-design.md](file:///D:/PLAYSPACE/database/documentation/schema-design.md)
- [api-realtime-contracts.md](file:///D:/PLAYSPACE/docs/architecture/api-realtime-contracts.md)
