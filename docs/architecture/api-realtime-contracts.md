# PLAYSPACE API and Real-Time Communication Contracts

> **Status:** Planned Contracts (Phase 0, Task 0.8)
> **Note:** This is a contract design document only. No application code, DTO implementations, WebSocket gateways, or SQL migrations have been created.
> **Legend:**
> - **[Approved]**: Confirmed architectural or product decision.
> - **[Recommended]**: Proposed API or WebSocket contract convention for review.
> - **[Open Technical Detail]**: Decision requiring confirmation before or during Phase 1 implementation.

---

## A. Communication Architecture

PLAYSPACE uses distinct communication channels based on latency, durability, and media-routing requirements **[Approved]**:

| Channel | Endpoints / Parties | Purpose | Authority |
| :--- | :--- | :--- | :--- |
| **HTTPS REST (`/api/v1`)** | Flutter User App → NestJS; React Admin Control Center → NestJS | CRUD operations, auth sync, history pagination, friend/block actions, room creation/join, voice token issuance, moderation, and `/api/v1/admin/*` management. | NestJS Backend |
| **WSS WebSockets** | Flutter User App ↔ NestJS WebSocket Gateways | Real-time room events, player presence, typing indicators, room chat, DM delivery/deletion notifications, game session synchronization, and live alerts. | NestJS Backend |
| **Supabase Auth (HTTPS)** | Flutter / React → Supabase Auth | User sign-up, login, token refresh, and JWT issuance (NestJS verifies JWTs via Supabase signing keys). | Supabase Auth |
| **PostgreSQL (SQL / Backend DB Access)** | NestJS → Supabase PostgreSQL | All persistent reads/writes across the 22 entities (`schema-design.md`). See Section C for service-role vs. user-scoped JWT database access strategy. | NestJS Backend |
| **LiveKit + WebRTC** | Flutter User App ↔ LiveKit Cloud; NestJS → LiveKit Cloud (Server API) | Direct client-to-LiveKit audio media streams using short-lived tokens issued by NestJS; NestJS uses LiveKit server APIs for room/participant control (e.g., evicting banned users). **NestJS never relays voice media.** | LiveKit Cloud (Media) / NestJS (Authorization) |

---

## B. REST API Conventions

### 1. Base Path, Versioning & Admin Path Reconciliation
- **Base Path**: `/api/v1` **[Recommended]**.
- **Admin Path Reconciliation**: `system-architecture.md` conceptually referenced `/admin/*`, whereas `development-standards.md` proposed `/api/v1/admin/*`. **Decision**: All administrative endpoints are standardized under **`/api/v1/admin/*`** so all REST endpoints share consistent versioning **[Recommended]**.

### 2. Resource Naming & HTTP Methods **[Recommended]**
- Lowercase `kebab-case` plural nouns (e.g., `/api/v1/rooms`, `/api/v1/friend-requests`, `/api/v1/moderation-reports`).
- `GET` → `200 OK` (read/list)
- `POST` → `201 Created` (create resource) or `200 OK` (action endpoints: `/voice-token`, `/accept`, `/ban`)
- `PATCH` → `200 OK` (partial update)
- `DELETE` → `200 OK` (when returning standard JSON envelope) or `204 No Content` (must have **no response body**)

### 3. Standard Response Envelopes & Error Mapping **[Recommended]**
**Success (`200` / `201`):**
```json
{
  "success": true,
  "data": {},
  "meta": {
    "timestamp": "2026-12-13T10:00:00.000Z",
    "correlationId": "uuid"
  }
}
```
**Error (`4xx` / `5xx`):**
```json
{
  "success": false,
  "error": {
    "code": "FORBIDDEN_ACTION",
    "message": "Human-readable error summary.",
    "details": []
  },
  "meta": {
    "timestamp": "2026-12-13T10:00:00.000Z",
    "path": "/api/v1/rooms",
    "correlationId": "uuid"
  }
}
```

| HTTP Status | Meaning | Representative Error Codes | Retry Safe? |
| :--- | :--- | :--- | :--- |
| `400 Bad Request` | Malformed JSON, DTO validation failure, or invalid query/cursor parameters | `VALIDATION_ERROR`, `INVALID_CURSOR` | No (fix request) |
| `401 Unauthorized` | Missing, expired, malformed, or unverifiable Supabase JWT | `UNAUTHORIZED`, `TOKEN_EXPIRED`, `INVALID_TOKEN` | Only after token refresh |
| `403 Forbidden` | Insufficient RBAC role, `suspended`/`banned` account, `USER_BLOCKED`, or expired delete window | `FORBIDDEN_ACTION`, `ACCOUNT_SUSPENDED`, `ACCOUNT_BANNED`, `USER_BLOCKED`, `DELETE_WINDOW_EXPIRED` | No |
| `404 Not Found` | Resource does not exist or caller lacks visibility (must not leak private room/DM existence) | `RESOURCE_NOT_FOUND` | No |
| `409 Conflict` | State conflict (reverse pending friend request, room full, active game session, idempotency payload mismatch) | `CONFLICT`, `ROOM_FULL`, `GAME_SESSION_ALREADY_ACTIVE`, `IDEMPOTENCY_KEY_CONFLICT` | No (resolve state) |
| `413 Payload Too Large` | Request body or uploaded file exceeds maximum size limit | `PAYLOAD_TOO_LARGE`, `FILE_TOO_LARGE` | No |
| `429 Too Many Requests` | Rate limit exceeded on REST endpoint or action | `RATE_LIMIT_EXCEEDED` | Yes (with backoff / `Retry-After`) |
| `500 Internal Server Error` | Unexpected server/application failure | `INTERNAL_SERVER_ERROR` | Yes (bounded backoff for idempotent calls) |
| `502 Bad Gateway` | Invalid or failed upstream response (e.g., Supabase Auth or LiveKit API) | `BAD_GATEWAY` | Yes (exponential backoff) |
| `503 Service Unavailable` | Temporary PostgreSQL, Supabase Auth, or LiveKit outage | `SERVICE_UNAVAILABLE` | Yes (exponential backoff) |
| `504 Gateway Timeout` | Upstream dependency timed out (e.g., PostgreSQL, Supabase Auth, or LiveKit API) | `GATEWAY_TIMEOUT` | Yes (exponential backoff for idempotent calls) |

> **Non-Leakage & Safe Error Rule**: Private resources (e.g., private rooms or DM conversations the caller does not belong to) must return `404 RESOURCE_NOT_FOUND` or generic `403 FORBIDDEN_ACTION` without confirming whether the resource or a user block exists. Unexpected `5xx` errors (`500`, `502`, `504`) must never expose stack traces, SQL errors, or sensitive internal details to clients.

### 4. Validation, Pagination, Sorting & Idempotency **[Recommended]**
- **Validation**: NestJS global `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`); `400 Bad Request` on invalid input.
- **Pagination**:
  - *Lists / Catalogs / Admin Tables*: Offset pagination (`?page=1&limit=20`, max `limit=100`, `sortBy`, `sortOrder=asc|desc`), returning `meta.pagination`.
  - *Room Chat & DM History*: Deterministic composite cursor pagination using **`(created_at, id)`** ordered `(created_at DESC, id DESC)` (with `id` as a strict tie-breaker when timestamps match). Responses return `nextCursor` (encoded `(created_at, id)` of the last item) and `hasMore`. The accepted `schema-design.md` currently defines `idx_messages_room_created` on `messages(room_id, created_at DESC)` and `idx_dm_conv_created` on `direct_messages(conversation_id, created_at DESC)` (covering `created_at DESC` only, not `(created_at DESC, id DESC)`). Extending those Phase 1 migration indexes to include `id DESC` for optimal tie-breaker indexing remains an **[Open Technical Detail]**.
- **Idempotency**: Safe-retry endpoints (e.g., `POST /api/v1/auth/sync`, `POST /api/v1/dm/conversations`, `PUT/POST` block/unblock, `DELETE` unfriend) are idempotent by design; message-send and game-session creation endpoints accept `Idempotency-Key` / `clientMessageId` per Sections E and G **[Recommended]**.
- **File Uploads**: Whether avatar uploads use pre-signed Supabase Storage URLs or backend-proxied uploads remains an **[Open Technical Detail]**, but any implementation must enforce these **minimum security requirements** **[Recommended]**:
  - Authenticated upload authorization (`JwtAuthGuard` + `AccountStatusGuard`).
  - Strict MIME allowlist (e.g., `image/jpeg`, `image/png`, `image/webp`) with **actual file-content / magic-byte verification** (never trusting filename extensions alone).
  - Enforced maximum file size limit (returning `413 Payload Too Large` if exceeded).
  - Server-generated UUID object naming and `userId`-scoped path isolation (stripping user-supplied paths/filenames).
  - Restricted storage bucket/object permissions preventing unauthorized public listing or overwrites.
  - Server-side upload completion verification (verifying object existence, size, and content type) before updating `users.avatar_url`.

---

## C. Authentication and Authorization Contracts

- **JWT Validation Requirements**: Clients include `Authorization: Bearer <supabase_access_token>` on REST calls and in the WebSocket handshake `auth` payload. NestJS `JwtAuthGuard` must strictly validate **[Approved & Recommended]**:
  - **Issuer (`iss`)**: Must match the configured Supabase Auth issuer URL for the project.
  - **Audience (`aud`)**: Must match the expected Supabase audience claim (e.g., `authenticated`, verified against project configuration).
  - **Temporal Claims (`exp`, `nbf`)**: Reject expired tokens (`exp`) or not-yet-valid tokens (`nbf`) with minimal clock-skew tolerance.
  - **Permitted Signing Algorithms**: Enforce an explicit algorithm allowlist matching the target Supabase project's signing configuration (never `none` or unverified algorithms; exact algorithm verified during Phase 1 setup **[Open Technical Detail]**).
  - **JWKS Caching & Key Rotation**: Cache published Supabase JWKS keys with a bounded TTL; if a token presents an unknown `kid` (key rotation), perform a rate-limited/coalesced JWKS refresh before rejecting.
  - **Rejection**: Any malformed, unsigned, expired, wrong-`iss`/`aud`, or unverifiable token is rejected immediately with `401 Unauthorized` (REST) or handshake failure (WebSocket).
- **Account Status Enforcement**: `AccountStatusGuard` queries `users.status` (`active`, `suspended`, `banned`) and rejects `suspended`/`banned` users with `403 Forbidden` (`ACCOUNT_SUSPENDED` / `ACCOUNT_BANNED`) **[Approved]**.
- **RBAC Enforcement**: `RolesGuard` enforces least-privilege access across `player`, `moderator`, `user_admin`, `game_admin`, `technical_admin`, `analyst`, and `super_admin` **[Approved]**.
- **Public vs. Protected Endpoints**: Only health checks (`/api/v1/health`) are public; all user, social, room, DM, game, voice, notification, and `/api/v1/admin/*` endpoints require valid JWT authentication.
- **Token Expiration & Refresh**: Clients refresh expired Supabase JWTs directly with Supabase Auth and reconnect WebSockets with the refreshed token **[Approved]**.
- **Supabase Service-Role Key, RLS & Database Access Strategy** **[Approved & Open Technical Detail]**:
  - **Critical Rule**: The Supabase **service-role key bypasses Row Level Security (RLS)**. RLS **does not** protect any database operation executed with the service-role key, and `SUPABASE_SERVICE_ROLE_KEY` (along with `LIVEKIT_API_SECRET`) must remain strictly on the NestJS backend—never exposed to Flutter or React clients.
  - **Database Access Tiers**:
    1. *User-Scoped Operations*: Standard user-owned reads/writes (e.g., reading own `user_preferences` or `notifications`) can execute using the caller's authenticated Supabase JWT so PostgreSQL RLS policies enforce row-level isolation as defense-in-depth.
    2. *Privileged Backend Operations*: Cross-user, system, and security-sensitive operations (e.g., `audit_logs` insertion, admin user bans/suspensions, case-scoped moderation review, room capacity `SELECT ... FOR UPDATE`, canonical pair `pg_advisory_xact_lock`, server-authoritative `game_scores`, and masking `direct_messages.content` on `deleted_for_everyone_at`) require the backend service-role client.
    3. *Mandatory NestJS Authorization*: NestJS authentication and authorization guards (`JwtAuthGuard`, `AccountStatusGuard`, `RolesGuard`, membership, and block checks) are **mandatory** for every request regardless of whether user-scoped JWT or service-role database access is used.
  - **Open Detail**: The exact per-repository split between user-scoped JWT Supabase clients and backend service-role database access will be finalized in Task 0.9 / Phase 1 **[Open Technical Detail]**.

---

## D. WebSocket Contracts

### 1. Connection, Auth & Namespaces **[Recommended]**
- **Transport**: Single primary namespace (e.g., `/ws` or default `/`) authenticated during handshake via Supabase JWT. Unauthenticated or `suspended`/`banned` connections are rejected immediately.
- **Room Subscriptions**: Sockets join logical server-side channels (`user:<userId>`, `room:<roomId>`, `dm:<conversationId>`) **only** after the backend verifies membership in PostgreSQL.

### 2. Event Naming & Envelope **[Recommended]**
- **Convention**: `domain:action` in lowercase `snake_case`, distinguishing **client commands** from **server-generated events**:
  - Client commands: `room:join`, `room:leave`, `chat:send`, `dm:send`, `dm:typing`, `game:ready`, `game:input` *(note: session creation uses REST, not a WS `game:start` command, and clients cannot authoritatively declare online/offline presence)*.
  - Server events: `room:player_joined`, `room:player_left`, `room:closed`, `chat:message`, `dm:message`, `dm:message_deleted`, `dm:user_typing`, `presence:changed`, `game:player_ready`, `game:started`, `game:state`, `game:ended`, `notification:new`, `system:force_disconnect`, `system:error`.
- **Payload Envelope**: `{ "event": "...", "data": {}, "meta": { "timestamp": "...", "correlationId": "..." } }`.

### 3. Authorization, Revocation, Ordering & Reconnection **[Recommended]**
- **Mandatory Multi-Point Authorization**: Joining a WebSocket channel **never** grants permanent authorization. NestJS must verify authorization:
  1. **Handshake**: Validate Supabase JWT and check `AccountStatusGuard` (`users.status = 'active'`).
  2. **Channel Subscription**: Verify `userId` match (`user:<userId>`), active `room_members` (`room:<roomId>`), or `dm_conversations` participation (`dm:<conversationId>`) in PostgreSQL before joining the socket to the channel.
  3. **Every Sensitive Client Command**: Re-verify active membership, `users.status`, and bidirectional `user_blocks` before executing commands (`chat:send`, `dm:send`, `game:input`, etc.).
  4. **Before Sensitive Server Events**: Ensure revoked/removed/blocked users do not receive room, DM, or game broadcasts.
  5. **On Membership, Block, or Account-Status Changes**: Immediately remove/unsubscribe the affected user's sockets from impacted `room:<id>` or `dm:<id>` channels; if `suspended` or `banned`, emit `system:force_disconnect` and terminate all active sockets for that user.
  6. **On Reconnect & Resubscribe**: Re-run full handshake validation and re-verify channel membership in PostgreSQL before re-joining channels.
- **Acknowledgements & Deduplication**: Client commands return an ACK (`{ "ok": true, "data": ... }` or `{ "ok": false, "error": ... }`). `chat:send` and `dm:send` accept `clientMessageId` for duplicate suppression; `game:state` carries monotonic `sequence` numbers.
- **Reconnection**: Clients use exponential backoff, re-authenticate with a valid JWT, re-subscribe to authorized channels, and catch up missed messages via REST `(created_at, id)` cursor pagination.

---

## E. Direct Messaging Contracts

Aligned with `dm_conversations`, `dm_conversation_participants`, `direct_messages`, and `dm_message_deletions` (`schema-design.md`) **[Approved]**:

### REST Endpoints
- `POST /api/v1/dm/conversations` — Get or atomically create a 1:1 conversation (`participant_low_id < participant_high_id` + both `dm_conversation_participants` rows). Acquires canonical pair `pg_advisory_xact_lock` and checks bidirectional `user_blocks` (`403 USER_BLOCKED` if blocked).
- `GET /api/v1/dm/conversations` — List user's conversations (derived latest visible message per user—no shared `last_message_preview`, plus unread count excluding `dm_message_deletions`, archive/mute state).
- `PATCH /api/v1/dm/conversations/:id/preferences` — Update per-user `is_archived`, `is_muted`, or `last_read_at` (read state).
- `GET /api/v1/dm/conversations/:id/messages` — Composite cursor-paginated history (`?cursor=<created_at_id>&limit=50`, ordered `(created_at DESC, id DESC)`). Excludes messages in `dm_message_deletions` for `currentUserId`; masks `content: null` + `isDeletedForEveryone: true` when `deleted_for_everyone_at IS NOT NULL`.
- `POST /api/v1/dm/conversations/:id/messages` — Send DM (requires canonical pair lock + bidirectional `user_blocks` check + participant validation; transactional insert + emits `dm:message` to both participants).
- `DELETE /api/v1/dm/messages/:messageId/for-me` — Inserts `(message_id, currentUserId)` into `dm_message_deletions`. Affects only requester's history and unread counts.
- `DELETE /api/v1/dm/messages/:messageId/for-everyone` — Allowed only if `requesterId === sender_id` and server time is within the configurable **15-minute** limit (`403 DELETE_WINDOW_EXPIRED` otherwise). Sets `deleted_for_everyone_at` and `deleted_for_everyone_by`; emits `dm:message_deleted` to both participants.

### Delivery, Read States & Unread Counts **[Approved & Open Technical Detail]**
- **Accepted vs. Delivered vs. Read**:
  - *Accepted*: Backend validated membership and `user_blocks`, persisted `direct_messages` in PostgreSQL, and returned `201 Created` (or WS ACK) to the sender.
  - *Delivered*: Confirmed receipt by the recipient's client. **Successful WebSocket `dm:message` emission is NOT proof of delivery** (mobile sockets may be stale or drop packets). Note that `schema-design.md` does not currently include a per-message `delivered_at` column; whether delivery receipts are omitted in the initial release or added later is an **[Open Technical Detail]**.
  - *Read*: Persisted per conversation via `dm_conversation_participants.last_read_at` (updated via `PATCH /api/v1/dm/conversations/:id/preferences`).
- **Unread Counts Interaction**: Unread count for `currentUserId` counts messages sent by the other participant with `created_at > COALESCE(last_read_at, '-infinity')`, **excluding** rows in `dm_message_deletions` ("Delete for me") and **excluding** messages where `deleted_for_everyone_at IS NOT NULL` (so users are not shown unread badges for deleted placeholders) **[Recommended]**.

### Offline, Block & Real-Time Rules
- **Blocking**: Checked bidirectionally before conversation creation, message send, notification delivery, and DM WebSocket events (`dm:message`, `dm:user_typing`). Historical DMs remain visible after blocking **[Approved]**.
- **Offline / Reconnect**: Offline users receive missed DMs via `GET /api/v1/dm/conversations/:id/messages` on reconnect.

---

## F. Social and Room Communication Contracts

### Social (Friends & Blocking) **[Approved & Recommended]**
- `POST /api/v1/friend-requests` — Create `pending` request (checks `user_blocks` bidirectionally; returns `409 Conflict` if a reverse-direction `pending` request already exists).
- `POST /api/v1/friend-requests/:id/accept` — Atomic transaction updating `friend_requests.status = 'accepted'` and inserting canonical `friendships` row (`user_low_id < user_high_id`).
- `POST /api/v1/friend-requests/:id/reject` | `cancel` | `withdraw` — Updates request status accordingly.
- `DELETE /api/v1/friends/:userId` — Removes `friendships` row.
- `POST /api/v1/blocks` / `DELETE /api/v1/blocks/:userId` — Acquires canonical pair `pg_advisory_xact_lock`, creates/removes `user_blocks` row.
- **Presence Authority & Typing**:
  - **Backend-Derived Connection Presence**: The NestJS backend authoritatively derives `online` and `offline` presence strictly from authenticated WebSocket connection lifecycle events (handshake connect, clean disconnect, and heartbeat timeout) and broadcasts `presence:changed` to relevant room/friend subscribers. **Clients must never authoritatively declare themselves `online` or `offline`.**
  - **User-Selected Activity States (Proposal)**: Any optional user-selected availability states (such as `away` or `busy`) are distinct from actual connection presence and are unapproved **[Recommended / Proposal]** features requiring product confirmation before Phase 1.
  - **Typing Indicators (`dm:typing` command vs. `dm:user_typing` event)**:
    - *Client Command (`dm:typing`)*: Client sends `{ conversationId, isTyping }`. NestJS validates sender's `users.status = 'active'`, `dm_conversation_participants` membership, and absence of bidirectional `user_blocks`.
    - *Server Notification (`dm:user_typing`)*: Emitted **only** to the *other* participant's active sockets in `dm:<conversationId>` (never echoed to sender, and suppressed if blocked).
    - *Ephemeral Expiration & Cleanup*: Held in memory with a short auto-expiration TTL (e.g., a few seconds if no refresh/stop arrives) and immediately cleared on socket disconnect, block creation, membership change, or account suspension/ban.

### Rooms & Room Messaging **[Approved & Recommended]**
- `POST /api/v1/rooms` — Atomic transaction creating `rooms` (`max_participants` 2–20, target 8–20) and host's `room_members` (`role = 'host'`).
- `POST /api/v1/rooms/:id/join` — Single transaction acquiring `SELECT ... FOR UPDATE` on `rooms`, checking `status = 'active'` and active count `< max_participants`, inserting `room_members`, and emitting `room:player_joined`.
- `POST /api/v1/rooms/:id/leave` — Sets `left_at` on `room_members`. If the leaving user is the active `host`, the backend executes a deterministic **host-transfer or room-closure** policy **[Recommended — pending product approval]** within a single transaction satisfying Task 0.7 host-integrity constraints:
  1. Select the **earliest-joined eligible active room member** (`left_at IS NULL`, ordered by `joined_at ASC`), using `user_id ASC` as a deterministic tie-breaker.
  2. Atomically update the departing host's `room_members` row (`left_at` set / `role` cleared from `'host'`) **before** promoting the successor's `room_members` row to `role = 'host'` and updating `rooms.host_id`—an ordering that satisfies Task 0.7's active-host partial unique index (`WHERE role = 'host' AND left_at IS NULL`) while deferred `CONSTRAINT TRIGGER`s validate the final state at commit.
  3. If no eligible active member remains, close the room (`rooms.status = 'closed'`, `closed_at` set).
  - Emits `room:player_left` (and `room:closed` if closed).
- `POST /api/v1/rooms/:id/invitations` — Checks `user_blocks` bidirectionally; creates `room_invitations` and emits `invite:received`.
- `GET /api/v1/rooms/:id/messages` & `POST /api/v1/rooms/:id/messages` (or WS `chat:send`) — Requires active `room_members`; `GET` uses `(created_at DESC, id DESC)` composite cursor pagination; `POST`/`chat:send` emits `chat:message`.
- `POST /api/v1/moderation-reports` — Submit user, room, room-message, or DM report.
- `/api/v1/admin/*` — Role-guarded endpoints (`Users`, `Rooms`, `Games`, `Moderation`, `Analytics`, `Audit Logs`) writing append-only `audit_logs` on sensitive actions.

---

## G. Multiplayer Game Communication Contracts **[Approved & Recommended]**

### 1. Canonical Session Creation & Lifecycle
- **Canonical Creation Mechanism**: **`POST /api/v1/rooms/:id/games/sessions`** is the **single canonical endpoint** to start a game session (replacing a separate WebSocket `game:start` creator). REST provides explicit `400`/`403`/`409` validation responses and `Idempotency-Key` retry protection before broadcasting `game:started` over WebSockets **[Recommended]**.
- **Retries, Concurrency & Duplicate Starts (`Idempotency-Key`)**: Clients send an `Idempotency-Key` header; the backend enforces at most one `in_progress` `game_sessions` row per room **[Recommended & Open Technical Detail]**:
  - *Database-Level Concurrency Protection*: Concurrent start requests for the same room must be protected against race conditions at the **database transaction level** (evaluating a room-level transaction lock or suitable database constraint during Phase 1; exact mechanism and any schema change remain an **[Open Technical Detail]**).
  - *Same key + same request payload*: Returns the already-created `game_sessions` response without starting a second session.
  - *Same key + different request payload* (e.g., different `gameId` or `roomId`): Rejects with `409 Conflict` (`IDEMPOTENCY_KEY_CONFLICT`).
  - *Concurrent duplicate requests*: Serialized/locked per `(roomId, Idempotency-Key)` so only one session is created and the duplicate awaits/receives the same outcome.
  - *Different key when a session is already `in_progress`*: Rejects with `409 Conflict` (`GAME_SESSION_ALREADY_ACTIVE`).
  - *Backend restart / durability*: In-memory idempotency tracking is **not durable** across NestJS restarts; supporting durable cross-restart idempotency requires a Phase 1 idempotency persistence mechanism or schema extension (**[Open Technical Detail]**).
- **Lifecycle Stages** (compatible with `game_sessions.status IN ('in_progress', 'completed', 'aborted')` and `game_scores` in `schema-design.md`):
  1. **Lobby / Preparation & Readiness**: Players in an active room exchange ephemeral readiness signals in memory via WS `game:ready` → `game:player_ready` before the host starts the session.
  2. **Game Start**: Host calls `POST /api/v1/rooms/:id/games/sessions`. Backend verifies host role, `games.is_enabled = true`, and active player count (`min_players`..`max_players`), inserts `game_sessions` (`status = 'in_progress'`), initializes authoritative in-memory game state, and broadcasts `game:started`.
  3. **Active Gameplay**: Clients send `game:input` (never final scores). NestJS validates inputs, advances authoritative in-memory state, and emits `game:state` with monotonic `sequence` numbers.
  4. **Disconnection & Reconnection**: Disconnected players receive an in-memory grace window; if they reconnect within the window, NestJS re-validates room membership and sends the latest in-memory `game:state` snapshot so they can resume.
  5. **Completion or Cancellation**: On normal completion, NestJS computes final scores, persists `game_scores` transactionally, updates `game_sessions.status = 'completed'` + `ended_at`, and emits `game:ended`. If aborted (host/room closed, insufficient players, or crash recovery), `game_sessions.status` is updated to `'aborted'` + `ended_at` without fabricating scores.
  6. **Score Retrieval**: Clients query `GET /api/v1/games/sessions/:sessionId/scores` via REST.

### 2. In-Memory Game State Limitations & Scaling **[Approved & Open Technical Detail]**
- **Single-Instance Assumption**: While **Redis remains deferred**, authoritative game-loop state and active WebSocket room registries reside in **single-instance NestJS process memory**. Multi-instance horizontal scaling is not supported without adding a shared coordination layer.
- **No In-Memory Durability / Process Restarts**: In-memory game state is **ephemeral**—if the NestJS process crashes or restarts mid-game, active game-loop state is lost and **the game cannot safely continue**. On startup/recovery, orphaned `game_sessions` in `'in_progress'` must be transitioned to `'aborted'` (`ended_at` set) without writing fabricated `game_scores`, and players must start a new session.
- **Future Scaled Deployment**: Supporting multiple NestJS instances later will require introducing Redis (currently deferred) for cross-instance WebSocket pub/sub and either sticky session routing or externalized game-state coordination.

---

## H. Voice Communication Contracts **[Approved & Open Technical Detail]**

- **Token Issuance**: `POST /api/v1/rooms/:id/voice-token` verifies the caller is an active `room_members` participant and `users.status = 'active'` (never `suspended`/`banned`), then returns a **short-lived LiveKit access token** scoped to that room and user identity.
- **Media Path**: Flutter User App connects directly to **LiveKit Cloud** via WebRTC using that token. **NestJS never relays WebRTC audio/video media.**
- **Lifecycle, Banning & Unused-Token Admission Strategy**:
  - LiveKit handles WebRTC join/leave/mute media signaling directly; token refresh before expiry requires calling `/voice-token` again (re-validating room membership and account status).
  - When a user is banned or suspended:
    1. **Pre-Admission Authorization**: NestJS immediately stops issuing new voice tokens (`AccountStatusGuard` rejects `/voice-token`).
    2. **Removal of Already-Connected Participant**: NestJS invokes LiveKit server-side `removeParticipant` to disconnect any active LiveKit session.
    3. **Unused Token Expiration**: An already-issued, unexpired token is **not** guaranteed to be instantly revoked by `removeParticipant` alone and remains an exposure risk until its short TTL expires.
    4. **Post-Join Webhook Detection vs. Provider Controls**: A LiveKit `participant_joined` webhook (triggering a backend `users.status` check + `removeParticipant`) provides **post-join detection and rapid eviction**, **not** guaranteed pre-admission prevention. Whether LiveKit Cloud supports pre-admission rejection, token revocation, or room-level participant permission blocks must be verified against LiveKit documentation during Phase 1 **[Open Technical Detail]**.

---

## I. Notifications Contracts **[Approved & Recommended]**

- `GET /api/v1/notifications` — Paginated retrieval of persistent `notifications` (friend requests, room invites, moderation notices).
- `PATCH /api/v1/notifications/:id/read` & `POST /api/v1/notifications/read-all` — Marks persistent notifications as read (`is_read = true`, `read_at`).
- **Real-Time Delivery**: When online, NestJS emits `notification:new` over WebSocket (`user:<userId>`); when offline, notifications remain persisted in PostgreSQL for REST retrieval upon reconnect. Blocked-user notifications are suppressed.

---

## J. Reliability, Security and Performance **[Recommended]**

- **Rate Limiting**: Per-user/IP throttling on REST (`/voice-token`, `/messages`, `/friend-requests`, `/auth/sync`) and WebSocket events (`chat:send`, `dm:send`, `game:input`).
- **Input Validation & Payload Limits**: Strict DTO validation; bounded message length (e.g., max 2,000 chars) and WebSocket frame size limits.
- **Timeouts & Retries**: Backend DB/LiveKit calls use bounded timeouts; clients retry idempotent `GET`/sync requests with exponential backoff and avoid blind retries on non-idempotent `POST` without `clientMessageId`.
- **Connection Limits**: Per-user max concurrent WebSocket connections to prevent resource exhaustion.
- **Logging & Correlation IDs**: Every REST request and WebSocket event carries/generates a `correlationId` logged in structured JSON (never logging JWTs, passwords, `SUPABASE_SERVICE_ROLE_KEY`, or `LIVEKIT_API_SECRET`).
- **Failure Behavior**: Map upstream/dependency failures consistently with Section B.3 without crashing NestJS or exposing stack traces or sensitive internal details:
  - `502 Bad Gateway` (`BAD_GATEWAY`) for invalid or failed upstream responses (e.g., Supabase Auth or LiveKit API).
  - `503 Service Unavailable` (`SERVICE_UNAVAILABLE`) for temporary PostgreSQL, Supabase Auth, or LiveKit unavailability.
  - `504 Gateway Timeout` (`GATEWAY_TIMEOUT`) for upstream dependency timeouts.

---

## K. Contract Examples **[Recommended]**

### 1. REST: Issue Short-Lived LiveKit Voice Token (`POST /api/v1/rooms/:id/voice-token`)
**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "roomId": "550e8400-e29b-41d4-a716-446655440000",
    "livekitUrl": "wss://playspace.livekit.cloud",
    "token": "<short-lived-livekit-jwt>",
    "expiresInSeconds": 300
  },
  "meta": {
    "timestamp": "2026-12-13T10:00:00.000Z",
    "correlationId": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d"
  }
}
```

### 2. REST: Error Envelope (`403 Forbidden` — Delete-for-Everyone Window Expired)
```json
{
  "success": false,
  "error": {
    "code": "DELETE_WINDOW_EXPIRED",
    "message": "Messages can only be deleted for everyone within 15 minutes of sending.",
    "details": []
  },
  "meta": {
    "timestamp": "2026-12-13T10:20:00.000Z",
    "path": "/api/v1/dm/messages/7c9e6679-7425-40de-944b-e07fc1f90ae7/for-everyone",
    "correlationId": "109156be-c4fb-41ea-b1b4-efe1671c5836"
  }
}
```

### 3. WebSocket: Server Event (`dm:message_deleted`)
```json
{
  "event": "dm:message_deleted",
  "data": {
    "conversationId": "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
    "messageId": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
    "deletionScope": "everyone",
    "deletedAt": "2026-12-13T10:05:00.000Z"
  },
  "meta": {
    "timestamp": "2026-12-13T10:05:00.000Z",
    "correlationId": "3f2504e0-4f89-11d3-9a0c-0305e82c3301"
  }
}
```

### 4. WebSocket: Authoritative Game State (`game:state`)
```json
{
  "event": "game:state",
  "data": {
    "sessionId": "d290f1ee-6c54-4b01-90e6-d701748f0851",
    "sequence": 42,
    "status": "in_progress",
    "state": {
      "round": 2,
      "scores": {
        "user-uuid-1": 120,
        "user-uuid-2": 95
      }
    }
  },
  "meta": {
    "timestamp": "2026-12-13T10:06:12.000Z",
    "correlationId": "6ba7b810-9dad-11d1-80b4-00c04fd430c8"
  }
}
```

---

## Open Technical Decisions Requiring Confirmation **[Open Technical Detail]**

1. **WebSocket Adapter**: Socket.IO (`@nestjs/platform-socket.io`) vs. native `ws` (`@nestjs/platform-ws`) and corresponding Flutter client package.
2. **Database Access Split (RLS vs. Service-Role)**: Exact per-repository mapping of user-scoped JWT Supabase clients vs. backend service-role client.
3. **Message Pagination Index Tie-Breaking**: `schema-design.md` currently defines `idx_messages_room_created` on `messages(room_id, created_at DESC)` and `idx_dm_conv_created` on `direct_messages(conversation_id, created_at DESC)` (`created_at DESC` only); extending these indexes in Phase 1 migrations to include `id DESC` for `(created_at DESC, id DESC)` tie-breaking.
4. **Durable Game-Session Idempotency & Concurrency Mechanism**: Persistence mechanism (e.g., Phase 1 idempotency store/schema extension vs. Redis) so `Idempotency-Key` state survives NestJS restarts, and exact database-level concurrency protection (room-level transaction lock vs. partial unique constraint) enforcing at most one `in_progress` `game_sessions` row per room.
5. **JWT Signing Algorithm & Project Config**: Verifying exact Supabase project `iss`, `aud`, and permitted signing algorithm(s) during Phase 1 setup.
6. **DM Delivery Receipts**: Whether per-message `delivered_at` receipts are omitted in the initial release or added via a future schema update.
7. **LiveKit Admission & Provider Controls**: Verifying LiveKit Cloud pre-admission / token-revocation / permission capabilities vs. post-join `participant_joined` webhook eviction, plus exact short-lived token TTL.
8. **Avatar / Media Upload Flow**: Direct pre-signed Supabase Storage upload vs. backend-proxied upload enforcing the minimum security requirements in Section B.4.
9. **Room Host-Transfer Selection Policy**: Confirming the proposed earliest-joined active member (`joined_at ASC`, tie-breaker `user_id ASC`) host-transfer rule.
10. **Exact Rate-Limit & Payload Thresholds**: Specific requests/minute and message character limits per endpoint/event.
11. **Game Disconnect Grace Period**: Exact timeout duration before a disconnected player forfeits or is removed from an active mini-game session.
