# PLAYSPACE Logical Database Design (`schema-design.md`)

> **Status:** Logical Database Design (Phase 0, Task 0.7)  
> **Note:** This is a logical database design document only. No SQL migrations, executable SQL, or Supabase schema changes have been created.  
> **Legend:**  
> - **[Approved]**: Confirmed architectural or product decision.  
> - **[Recommended]**: Proposed logical database design detail.  
> - **[Open Technical Detail]**: Item requiring verification or finalization during implementation.

---

## 1. Purpose and Scope

This document defines the logical Supabase PostgreSQL database design for PLAYSPACE, covering:
- Persistent entities, columns, data types, keys, constraints, and indexes.
- NestJS module write ownership and Supabase Auth (`auth.users`) integration.
- Row Level Security (RLS) defense-in-depth and backend authorization boundaries.
- Social lifecycles (friend requests, canonical friendships, bidirectional blocking).
- Room lifecycle, room messaging, 1:1 direct messaging, and dual DM deletion ("Delete for me" and "Delete for everyone").
- Server-authoritative mini-games, moderation evidence, privacy boundaries, and append-only audit logs.

---

## 2. Approved Architecture and Design Principles **[Approved]**

- **Database & Auth**: Supabase PostgreSQL with Row Level Security (RLS); Supabase Auth (`auth.users`) is the sole source of truth for credentials and authentication identities.
- **Backend Authority**: NestJS modular monolith performs server-side authentication (JWT verification) and authorization (`JwtAuthGuard`, `AccountStatusGuard`, `RolesGuard`). Service-role credentials remain strictly backend-only.
- **Transient vs. Persistent**: Persistent data belongs in PostgreSQL; temporary WebSocket connection mappings, typing indicators, and ephemeral Flame game-loop ticks remain in NestJS memory. Redis is deferred until scaling requires it.
- **Room Capacity**: Target 8–20 participants per room, enforced atomically.
- **Game Authority**: Game state and scores are server-authoritative; clients submit inputs, never final scores.

---

## 3. Entity Inventory **[Approved]**

| # | Entity | Category | Owning Module |
| :--- | :--- | :--- | :--- |
| 1 | `users` | Identity & Profile | Users Module |
| 2 | `user_preferences` | Preferences (1:1) | Users Module |
| 3 | `roles` | RBAC Catalog | Administration Module |
| 4 | `user_roles` | RBAC Assignments | Administration Module |
| 5 | `friend_requests` | Social | Social / Friends Module |
| 6 | `friendships` | Social | Social / Friends Module |
| 7 | `user_blocks` | Safety / Blocking | Social / Friends Module |
| 8 | `rooms` | Rooms | Rooms Module |
| 9 | `room_members` | Rooms | Rooms Module |
| 10 | `room_invitations` | Rooms | Rooms Module |
| 11 | `messages` (room messages) | Room Messaging | Messaging Module |
| 12 | `notifications` | Persistent Alerts | Notifications Module |
| 13 | `dm_conversations` | Direct Messaging | Messaging Module |
| 14 | `dm_conversation_participants` | Direct Messaging | Messaging Module |
| 15 | `direct_messages` | Direct Messaging | Messaging Module |
| 16 | `dm_message_deletions` | DM Deletion | Messaging Module |
| 17 | `games` | Mini-Games Catalog | Games Module |
| 18 | `game_sessions` | Mini-Games | Games Module |
| 19 | `game_scores` | Mini-Games | Games Module |
| 20 | `moderation_reports` | Moderation | Moderation Module |
| 21 | `suspicious_activity_flags` | Moderation | Moderation Module |
| 22 | `audit_logs` | Security / Audit | Administration Module |

---

## 4. Detailed Table Designs

### 4.1 `users`
- **Purpose**: Stores application user profiles and account status, linked 1:1 to `auth.users`.
- **Columns**:
  - `id` (`uuid`, NOT NULL) — Matches `auth.users(id)`
  - `username` (`varchar(32)`, NOT NULL)
  - `display_name` (`varchar(64)`, NOT NULL)
  - `avatar_url` (`text`, NULL)
  - `status` (`varchar(16)`, NOT NULL, default `'active'`) — `active`, `suspended`, `banned`
  - `suspended_until` (`timestamptz`, NULL)
  - `created_at` (`timestamptz`, NOT NULL)
  - `updated_at` (`timestamptz`, NOT NULL)
  - `deleted_at` (`timestamptz`, NULL) — Soft delete
- **PK**: `id`
- **FK**: `id` → `auth.users(id) ON DELETE RESTRICT` **[Recommended]**
- **Unique**: `username` (case-insensitive unique index recommended)
- **CHECK**: `status IN ('active', 'suspended', 'banned')`
- **Indexes**: `idx_users_status` on `(status)`, `idx_users_username_lower` on `(lower(username))`
- **Owning Module**: Users Module (Moderation/Administration Modules update `status` and `suspended_until`).
- **RLS & Privacy**: Distinguish **public profile fields** (`id`, `username`, `display_name`, `avatar_url`) from **private account information** (`status`, `suspended_until`, `deleted_at`, and internal timestamps). Broad client-read RLS policies must **not** expose private account fields; untrusted clients should only read public profile fields via a restricted view/column-scoped API, while users can read their own full profile and only the backend service-role updates `status` and `suspended_until`.

### 4.2 `user_preferences`
- **Purpose**: 1:1 table for user notification, privacy, audio, and interface preferences **[Approved]**.
- **Columns**:
  - `user_id` (`uuid`, NOT NULL)
  - `notify_friend_requests` (`boolean`, NOT NULL, default `true`)
  - `notify_room_invites` (`boolean`, NOT NULL, default `true`)
  - `notify_direct_messages` (`boolean`, NOT NULL, default `true`)
  - `privacy_allow_dm_from` (`varchar(16)`, NOT NULL, default `'friends'`) — `everyone`, `friends`, `none`
  - `audio_input_muted_default` (`boolean`, NOT NULL, default `false`)
  - `ui_theme` (`varchar(16)`, NOT NULL, default `'system'`)
  - `updated_at` (`timestamptz`, NOT NULL)
- **PK & FK**: `user_id` (PK, FK → `users(id) ON DELETE RESTRICT`) **[Approved / Recommended]** (scrubbed/retained per `[Open Technical Detail]` anonymization cleanup policy)
- **CHECK**: `privacy_allow_dm_from IN ('everyone', 'friends', 'none')`
- **Indexes**: Covered by PK (`user_id`).
- **Owning Module**: Users Module.
- **RLS**: User can read/update only their own `user_id` row.

### 4.3 `roles`
- **Purpose**: Catalog of platform roles (`player`, `moderator`, `user_admin`, `game_admin`, `technical_admin`, `analyst`, `super_admin`).
- **Columns**: `id` (`smallint`, PK), `name` (`varchar(32)`, NOT NULL, UNIQUE), `description` (`text`, NULL).
- **Owning Module**: Administration Module (seeded).
- **RLS**: Read-only for authenticated users; no client writes.

### 4.4 `user_roles`
- **Purpose**: Maps users to assigned RBAC roles.
- **Columns**: `user_id` (`uuid`), `role_id` (`smallint`), `assigned_by` (`uuid`, NULL), `assigned_at` (`timestamptz`, NOT NULL).
- **PK**: `(user_id, role_id)`
- **FK**: `user_id` → `users(id) ON DELETE RESTRICT`, `role_id` → `roles(id) ON DELETE RESTRICT`, `assigned_by` → `users(id) ON DELETE SET NULL` **[Recommended]** (optional nullable reference).
- **Indexes**: `idx_user_roles_user_id` on `(user_id)`.
- **Owning Module**: Administration Module (`Super Admin` only).
- **RLS**: No client writes; users may read their own roles.

### 4.5 `friend_requests`
- **Purpose**: Tracks friend request lifecycle (`pending`, `accepted`, `rejected`, `cancelled`, `withdrawn`) **[Approved]**.
- **Columns**: `id` (`uuid`, PK), `sender_id` (`uuid`, NOT NULL), `receiver_id` (`uuid`, NOT NULL), `status` (`varchar(16)`, NOT NULL), `created_at` (`timestamptz`), `updated_at` (`timestamptz`), `responded_at` (`timestamptz`, NULL).
- **FK**: `sender_id` → `users(id) ON DELETE RESTRICT`, `receiver_id` → `users(id) ON DELETE RESTRICT`.
- **CHECK**: `sender_id <> receiver_id`; `status IN ('pending', 'accepted', 'rejected', 'cancelled', 'withdrawn')`.
- **Unique**: Partial unique index on `(least(sender_id, receiver_id), greatest(sender_id, receiver_id)) WHERE status = 'pending'` **[Recommended]** to prevent duplicate/simultaneous pending requests.
- **Indexes**: `(receiver_id, status)`, `(sender_id, status)`.
- **Owning Module**: Social / Friends Module.
- **RLS**: Visible only to `sender_id` or `receiver_id`.

### 4.6 `friendships`
- **Purpose**: Canonical 1-row-per-friendship table **[Approved]**.
- **Columns**: `id` (`uuid`, PK), `user_low_id` (`uuid`, NOT NULL), `user_high_id` (`uuid`, NOT NULL), `created_at` (`timestamptz`, NOT NULL).
- **FK**: `user_low_id` → `users(id) ON DELETE RESTRICT`, `user_high_id` → `users(id) ON DELETE RESTRICT`.
- **Unique**: `(user_low_id, user_high_id)` **[Approved]**.
- **CHECK**: `user_low_id < user_high_id` **[Approved]** (also prevents self-friendships).
- **Indexes**: `idx_friendships_user_low` on `(user_low_id)`, `idx_friendships_user_high` on `(user_high_id)`.
- **Owning Module**: Social / Friends Module.
- **RLS**: Visible only to `user_low_id` or `user_high_id`.

### 4.7 `user_blocks`
- **Purpose**: Persistent user-blocking records enforced in both directions **[Approved]**.
- **Columns**: `blocker_id` (`uuid`, NOT NULL), `blocked_id` (`uuid`, NOT NULL), `reason` (`varchar(255)`, NULL), `created_at` (`timestamptz`, NOT NULL).
- **PK**: `(blocker_id, blocked_id)`.
- **FK**: `blocker_id` → `users(id) ON DELETE RESTRICT`, `blocked_id` → `users(id) ON DELETE RESTRICT`.
- **CHECK**: `blocker_id <> blocked_id`.
- **Indexes**: `idx_user_blocks_blocked_id` on `(blocked_id)` (supports fast bidirectional lookup).
- **Owning Module**: Social / Friends Module.
- **RLS**: Visible only to `blocker_id` (a user should not query who blocked them directly).

### 4.8 `rooms`
- **Purpose**: Social/game rooms with 8–20 participant target capacity **[Approved]**.
- **Columns**: `id` (`uuid`, PK), `name` (`varchar(64)`, NOT NULL), `host_id` (`uuid`, NOT NULL), `visibility` (`varchar(16)`, NOT NULL), `max_participants` (`smallint`, NOT NULL, default `20`), `status` (`varchar(16)`, NOT NULL, default `'active'`), `created_at` (`timestamptz`), `closed_at` (`timestamptz`, NULL), `deleted_at` (`timestamptz`, NULL).
- **FK**: `host_id` → `users(id) ON DELETE RESTRICT`.
- **CHECK**: `max_participants BETWEEN 2 AND 20` **[Recommended]** (minimum 2 participants to form a multiplayer/social room; 8–20 is the **[Approved]** design target), `visibility IN ('public', 'friends', 'private')`, `status IN ('active', 'closed')`.
- **Host Integrity**: `rooms.host_id` must always match an active `room_members` row (`left_at IS NULL`) with `role = 'host'`.
  - *Room creation*: Application transaction inserts `rooms` and the host's `room_members` (`role = 'host'`) row atomically.
  - *Host transfer*: Application transaction updates `rooms.host_id` and swaps `role` on the old/new `room_members` rows atomically.
  - *Host departure & membership deletion*: If the active host leaves (`left_at` set) or their membership row is modified/deleted, the transaction must atomically transfer `rooms.host_id` and `role = 'host'` to another active member, or close the room (`rooms.status = 'closed'`, `closed_at` set).
  - *Room closure*: Setting `rooms.status = 'closed'` records `closed_at` and ends the active-host requirement.
  - *Database-level enforcement*: Enforce via a partial unique index on `room_members(room_id) WHERE role = 'host' AND left_at IS NULL` (at most one active host per room) plus **deferred `CONSTRAINT TRIGGER`s** (evaluated at transaction commit) covering `INSERT`, `UPDATE`, and `DELETE` on **both** `rooms` and `room_members` to verify that every `'active'` room has exactly one active `'host'` member whose `user_id` equals `rooms.host_id` **[Recommended]**.
- **Indexes**: `(status, visibility, created_at DESC)`.
- **Owning Module**: Rooms Module.
- **RLS**: Public active rooms readable by authenticated users; private/friends rooms restricted to members/invitees.

### 4.9 `room_members`
- **Purpose**: Tracks active and historical room memberships.
- **Columns**: `id` (`uuid`, PK), `room_id` (`uuid`, NOT NULL), `user_id` (`uuid`, NOT NULL), `role` (`varchar(16)`, NOT NULL, default `'member'`), `joined_at` (`timestamptz`, NOT NULL), `left_at` (`timestamptz`, NULL).
- **FK**: `room_id` → `rooms(id) ON DELETE RESTRICT`, `user_id` → `users(id) ON DELETE RESTRICT`.
- **Unique**: Partial unique index on `(room_id, user_id) WHERE left_at IS NULL` (prevents duplicate active memberships), plus partial unique index on `(room_id) WHERE role = 'host' AND left_at IS NULL` (at most one active host per room).
- **CHECK**: `role IN ('host', 'member')`.
- **Host Consistency**: Covered by the deferred `CONSTRAINT TRIGGER` on `room_members` (`INSERT`, `UPDATE`, `DELETE`) and `rooms`, verifying `rooms.host_id` matches the active `host` row whenever `rooms.status = 'active'` **[Recommended]**.
- **Indexes**: `(room_id, left_at)`, `(user_id, left_at)`.
- **Owning Module**: Rooms Module.
- **RLS**: Readable by active members of `room_id`.

### 4.10 `room_invitations`
- **Purpose**: Tracks room invitations sent to users.
- **Columns**: `id` (`uuid`, PK), `room_id` (`uuid`, NOT NULL), `inviter_id` (`uuid`, NOT NULL), `invitee_id` (`uuid`, NOT NULL), `status` (`varchar(16)`, NOT NULL, default `'pending'`), `expires_at` (`timestamptz`, NOT NULL), `created_at` (`timestamptz`, NOT NULL).
- **FK**: `room_id` → `rooms(id) ON DELETE RESTRICT`, `inviter_id` → `users(id) ON DELETE RESTRICT`, `invitee_id` → `users(id) ON DELETE RESTRICT`.
- **CHECK**: `inviter_id <> invitee_id`; `status IN ('pending', 'accepted', 'declined', 'expired')`.
- **Indexes**: `(invitee_id, status, expires_at)`.
- **Owning Module**: Rooms Module.
- **RLS**: Readable only by `inviter_id` or `invitee_id`.

### 4.11 `messages` (Room Messages)
- **Purpose**: Persistent text chat messages within a room (separate from `direct_messages`) **[Approved]**.
- **Columns**: `id` (`uuid`, PK), `room_id` (`uuid`, NOT NULL), `sender_id` (`uuid`, NOT NULL), `content` (`text`, NOT NULL), `created_at` (`timestamptz`, NOT NULL), `deleted_at` (`timestamptz`, NULL).
- **FK**: `room_id` → `rooms(id) ON DELETE RESTRICT`, `sender_id` → `users(id) ON DELETE RESTRICT`.
- **Indexes**: `idx_messages_room_created` on `(room_id, created_at DESC)`.
- **Owning Module**: Messaging Module.
- **RLS**: Readable by active members of `room_id`.

### 4.12 `notifications`
- **Purpose**: Persistent notifications (missed friend requests, room invites, moderation notices). Real-time-only alerts (e.g., typing indicators) are not stored here **[Approved]**.
- **Columns**: `id` (`uuid`, PK), `user_id` (`uuid`, NOT NULL), `type` (`varchar(32)`, NOT NULL), `payload` (`jsonb`, NOT NULL), `is_read` (`boolean`, NOT NULL, default `false`), `created_at` (`timestamptz`, NOT NULL), `read_at` (`timestamptz`, NULL).
- **FK**: `user_id` → `users(id) ON DELETE RESTRICT` (post-anonymization purge of old notifications is an **[Open Technical Detail]**).
- **Indexes**: `(user_id, is_read, created_at DESC)`.
- **Owning Module**: Notifications Module.
- **RLS**: Readable/updatable only by `user_id`.

### 4.13 `dm_conversations`
- **Purpose**: Canonical 1:1 DM conversation between exactly two users **[Approved]**.
- **Columns**: `id` (`uuid`, PK), `participant_low_id` (`uuid`, NOT NULL), `participant_high_id` (`uuid`, NOT NULL), `created_at` (`timestamptz`, NOT NULL), `last_message_at` (`timestamptz`, NULL).
- **FK**: `participant_low_id` → `users(id) ON DELETE RESTRICT`, `participant_high_id` → `users(id) ON DELETE RESTRICT`.
- **Unique**: `(participant_low_id, participant_high_id)` **[Approved]**.
- **CHECK**: `participant_low_id < participant_high_id` **[Approved]**.
- **Participant Pair Immutability**: Prevent updates to `participant_low_id` or `participant_high_id` after conversation creation via a `BEFORE UPDATE` trigger, preserving the validity of all historical `direct_messages` **[Recommended]**.
- **Indexes**: `(participant_low_id, last_message_at DESC)`, `(participant_high_id, last_message_at DESC)`.
- **Owning Module**: Messaging Module.
- **RLS**: Readable only by `participant_low_id` or `participant_high_id`.

### 4.14 `dm_conversation_participants`
- **Purpose**: Stores per-user read, archive, and mute state for a DM conversation **[Approved]**.
- **Columns**: `conversation_id` (`uuid`, NOT NULL), `user_id` (`uuid`, NOT NULL), `last_read_at` (`timestamptz`, NULL), `is_archived` (`boolean`, NOT NULL, default `false`), `is_muted` (`boolean`, NOT NULL, default `false`).
- **PK**: `(conversation_id, user_id)`.
- **FK**: `conversation_id` → `dm_conversations(id) ON DELETE RESTRICT`, `user_id` → `users(id) ON DELETE RESTRICT`.
- **Indexes**: `(user_id, is_archived)`.
- **Owning Module**: Messaging Module.
- **RLS**: Readable/updatable only by `user_id`.

### 4.15 `direct_messages`
- **Purpose**: Stores 1:1 DM content and "Delete for everyone" metadata **[Approved]**.
- **Columns**: `id` (`uuid`, PK), `conversation_id` (`uuid`, NOT NULL), `sender_id` (`uuid`, NOT NULL), `content` (`text`, NOT NULL), `created_at` (`timestamptz`, NOT NULL), `deleted_for_everyone_at` (`timestamptz`, NULL), `deleted_for_everyone_by` (`uuid`, NULL).
- **FK**: `conversation_id` → `dm_conversations(id) ON DELETE RESTRICT`, `sender_id` → `users(id) ON DELETE RESTRICT`, `deleted_for_everyone_by` → `users(id) ON DELETE RESTRICT` (matches `sender_id` when non-null).
- **CHECK**: `deleted_for_everyone_by IS NULL OR deleted_for_everyone_by = sender_id` **[Recommended]** (enforces at the database level that only the original sender can be recorded as initiating "Delete for everyone").
- **Sender Membership**: Enforce definitively via a **`BEFORE INSERT OR UPDATE` database trigger** on `direct_messages` that verifies `NEW.sender_id` equals either `participant_low_id` or `participant_high_id` of `NEW.conversation_id` (covering both initial inserts and any updates to `sender_id` or `conversation_id`), paired with immutable `dm_conversations` participant columns **[Recommended]**.
- **Indexes**: `idx_dm_conv_created` on `(conversation_id, created_at DESC)` (supports conversation-history keyset pagination) **[Recommended]**.
- **Retention**: Uses `deleted_for_everyone_at` (not a separate `deleted_at` column) for DM soft deletion; per-user hiding uses `dm_message_deletions`. Both preserve the underlying row for moderation evidence.
- **Owning Module**: Messaging Module.
- **RLS**: RLS is row-level security and **does not mask individual columns**. Therefore, untrusted clients must **not** be permitted to directly query `direct_messages` via Supabase client/anon access. All DM reads must go through the **trusted NestJS backend**, which masks `content` (returning `null` or a placeholder flag) whenever `deleted_for_everyone_at IS NOT NULL`. Retained original `content` is accessible only through authorized backend moderation workflows.

### 4.16 `dm_message_deletions`
- **Purpose**: Stores per-user "Delete for me" records **[Approved]**.
- **Columns**: `message_id` (`uuid`, NOT NULL), `user_id` (`uuid`, NOT NULL), `deleted_at` (`timestamptz`, NOT NULL).
- **PK**: `(message_id, user_id)` **[Approved]**.
- **FK**: `message_id` → `direct_messages(id) ON DELETE RESTRICT`, `user_id` → `users(id) ON DELETE RESTRICT`.
- **Indexes**: `idx_dm_deletions_user_msg` on `(user_id, message_id)` (retained because the composite PK `(message_id, user_id)` begins with `message_id`, whereas user-scoped history queries filter by `user_id` first).
- **Owning Module**: Messaging Module.
- **Authorization & Client-Write Prevention**: Enforce definitively at **both** layers: untrusted clients cannot write directly to `dm_message_deletions` (no client `INSERT` RLS policy; all deletes go through the trusted NestJS backend), and a `BEFORE INSERT OR UPDATE` database trigger verifies that `dm_message_deletions.user_id` is one of the two canonical participants of `direct_messages.conversation_id` **[Recommended]**.
- **RLS**: Readable only by `user_id`; writes restricted to backend service-role.

### 4.17 `games`
- **Purpose**: Mini-game catalog managed by `Game Admin` / `Super Admin`.
- **Columns**: `id` (`uuid`, PK), `slug` (`varchar(32)`, NOT NULL, UNIQUE), `name` (`varchar(64)`, NOT NULL), `is_enabled` (`boolean`, NOT NULL, default `true`), `min_players` (`smallint`, NOT NULL), `max_players` (`smallint`, NOT NULL), `updated_at` (`timestamptz`, NOT NULL).
- **CHECK**: `min_players >= 1 AND max_players >= min_players`.
- **Owning Module**: Games Module.
- **RLS**: Readable by authenticated users; writes restricted to backend `Game Admin` / `Super Admin`.

### 4.18 `game_sessions`
- **Purpose**: Tracks mini-game sessions within a room.
- **Columns**: `id` (`uuid`, PK), `room_id` (`uuid`, NOT NULL), `game_id` (`uuid`, NOT NULL), `status` (`varchar(16)`, NOT NULL), `started_at` (`timestamptz`, NOT NULL), `ended_at` (`timestamptz`, NULL).
- **FK**: `room_id` → `rooms(id) ON DELETE RESTRICT`, `game_id` → `games(id) ON DELETE RESTRICT`.
- **CHECK**: `status IN ('in_progress', 'completed', 'aborted')`.
- **Indexes**: `(room_id, started_at DESC)`.
- **Owning Module**: Games Module.
- **RLS**: Readable by members of `room_id`.

### 4.19 `game_scores`
- **Purpose**: Stores server-validated player scores for completed `game_sessions` **[Approved]**.
- **Columns**: `id` (`uuid`, PK), `session_id` (`uuid`, NOT NULL), `user_id` (`uuid`, NOT NULL), `score` (`integer`, NOT NULL), `rank` (`smallint`, NULL), `recorded_at` (`timestamptz`, NOT NULL).
- **FK**: `session_id` → `game_sessions(id) ON DELETE RESTRICT`, `user_id` → `users(id) ON DELETE RESTRICT`.
- **Unique**: `(session_id, user_id)`.
- **Indexes**: `(user_id, recorded_at DESC)`.
- **Owning Module**: Games Module.
- **Session Participation Integrity**: `game_scores` must only be recorded for users who actually participated in that `game_session`. Because `room_members` tracks room-level joins/leaves rather than per-session participation (and a user may leave a room before a session ends), relying on `room_members` alone is insufficient; track active session participants in memory during the session and, if historical per-session auditability is required, add a dedicated `game_session_participants` join table in Phase 1 **[Open Technical Detail]**.
- **RLS**: Readable by session participants; writes strictly backend-only.

### 4.20 `moderation_reports`
- **Purpose**: Tracks user-submitted reports for rooms, room messages, DMs, or users.
- **Columns**: `id` (`uuid`, PK), `reporter_id` (`uuid`, NOT NULL), `reported_user_id` (`uuid`, NULL), `room_id` (`uuid`, NULL), `message_id` (`uuid`, NULL), `direct_message_id` (`uuid`, NULL), `reason` (`varchar(64)`, NOT NULL), `details` (`text`, NULL), `status` (`varchar(16)`, NOT NULL, default `'open'`), `reviewed_by` (`uuid`, NULL), `created_at` (`timestamptz`, NOT NULL), `reviewed_at` (`timestamptz`, NULL).
- **FK**: `reporter_id` → `users(id) ON DELETE RESTRICT`, `reported_user_id` → `users(id) ON DELETE RESTRICT`, `room_id` → `rooms(id) ON DELETE RESTRICT`, `message_id` → `messages(id) ON DELETE RESTRICT`, `direct_message_id` → `direct_messages(id) ON DELETE RESTRICT`, `reviewed_by` → `users(id) ON DELETE SET NULL` **[Recommended]** (optional nullable reference).
- **CHECK & Cross-Table Target Integrity**:
  - *Single-row `CHECK` constraints* on `moderation_reports`:
    - `status IN ('open', 'in_review', 'resolved', 'dismissed')`.
    - Mutually exclusive target combination constraint enforcing one of four valid shapes:
      1. **User-only report**: `reported_user_id IS NOT NULL`, `room_id IS NULL`, `message_id IS NULL`, `direct_message_id IS NULL`.
      2. **Room report**: `room_id IS NOT NULL`, `message_id IS NULL`, `direct_message_id IS NULL` (`reported_user_id` optional).
      3. **Room-message report**: `room_id IS NOT NULL`, `message_id IS NOT NULL`, `direct_message_id IS NULL` (`reported_user_id` optional).
      4. **Direct-message report**: `direct_message_id IS NOT NULL`, `room_id IS NULL`, `message_id IS NULL` (`reported_user_id` optional or equal to DM sender).
  - *Cross-table validations* (enforced via database triggers and/or trusted backend validation):
    - For **room-message reports**, `message_id` must belong to `room_id`, and if `reported_user_id` is provided, it must match `messages.sender_id`.
    - For **direct-message reports**, if `reported_user_id` is provided, it must match `direct_messages.sender_id` **[Recommended]**.
- **Indexes**: `(status, created_at ASC)`.
- **Owning Module**: Moderation Module.
- **RLS**: Reporter can read their own submitted reports; moderators/admins access via backend.

### 4.21 `suspicious_activity_flags`
- **Purpose**: Automated flags for abnormal score submissions or rapid spam **[Recommended]**.
- **Columns**: `id` (`uuid`, PK), `user_id` (`uuid`, NOT NULL), `flag_type` (`varchar(32)`, NOT NULL), `metadata` (`jsonb`, NOT NULL), `status` (`varchar(16)`, NOT NULL, default `'open'`), `created_at` (`timestamptz`, NOT NULL).
- **FK**: `user_id` → `users(id) ON DELETE RESTRICT`.
- **CHECK**: `status IN ('open', 'reviewed', 'dismissed')`.
- **Indexes**: `(status, created_at DESC)`.
- **Owning Module**: Moderation Module.
- **RLS**: Backend-only (no client access).

### 4.22 `audit_logs`
- **Purpose**: Append-only record of sensitive administrative and moderation actions **[Approved]**.
- **Columns**: `id` (`uuid`, PK), `actor_id` (`uuid`, NOT NULL), `actor_role` (`varchar(32)`, NOT NULL), `action_type` (`varchar(64)`, NOT NULL), `target_type` (`varchar(32)`, NOT NULL), `target_id` (`uuid`, NULL), `reason` (`text`, NULL), `metadata` (`jsonb`, NULL), `created_at` (`timestamptz`, NOT NULL).
- **FK**: `actor_id` → `users(id) ON DELETE RESTRICT`.
- **Indexes**: `(created_at DESC)`, `(actor_id, created_at DESC)`, `(target_id, created_at DESC)`.
- **Owning Module**: Administration Module.
- **RLS & Permissions**:
  - **Client roles (`anon`, `authenticated`)**: Zero direct privileges (`SELECT`, `INSERT`, `UPDATE`, `DELETE` denied via table grants and RLS).
  - **Application backend roles**: Backend-only `INSERT` and restricted `SELECT` (exposed only to `Super Admin`, plus scoped operational views for `Technical Admin` if approved, via the NestJS Administration Module); `UPDATE` and `DELETE` are explicitly revoked on `audit_logs` (with an append-only trigger as defense-in-depth).
  - **Privileged database ownership / Supabase superuser roles (`postgres`, `supabase_admin`)**: Unavoidably retain schema/DDL control at the database-engine level; therefore, append-only integrity is enforced across all client and application backend roles without claiming absolute engine-level immutability against a privileged database owner **[Approved & Recommended]**.

---

## 5. Primary Keys, Foreign Keys, Uniqueness and CHECK Summary

All tables use `uuid` primary keys (except `roles` using `smallint` and composite PKs on `user_roles`, `user_blocks`, `dm_conversation_participants`, and `dm_message_deletions`). Canonical ordering (`low_id < high_id`) is enforced via `CHECK` constraints on `friendships` and `dm_conversations` to guarantee uniqueness and prevent self-references.

### Foreign Key `ON DELETE` & Lifecycle Rules **[Recommended]**
- **Soft Deletion vs. Anonymization vs. Hard Deletion**:
  - *Soft deletion* sets `deleted_at` (or `deleted_for_everyone_at`) while preserving the row and its foreign-key references.
  - *Anonymization* replaces PII fields (`username`, `display_name`, `avatar_url`) with non-identifying placeholders while retaining the `users.id` UUID.
  - *Hard deletion* physically removes the row and is avoided for evidence-sensitive records.
- **Evidence-Sensitive & Core Relationships**: All primary identity, room, DM, game-score, moderation, and audit foreign keys use **`ON DELETE RESTRICT`** so evidence cannot be silently cascade-deleted. Optional nullable administrative references (`user_roles.assigned_by`, `moderation_reports.reviewed_by`) use **`ON DELETE SET NULL`**.
- **Supabase Auth Deletion & FK Lifecycle**: `users.id` references `auth.users(id)` with **`ON DELETE RESTRICT`** (never `ON DELETE CASCADE`), so a direct deletion on `auth.users` cannot accidentally cascade-delete `users` or wipe evidence. When a user requests account deletion, the NestJS backend executes a **soft-delete and profile-anonymization lifecycle**: it marks `users.deleted_at`, scrubs PII (`username`, `display_name`, `avatar_url`), disables/revokes login access in Supabase Auth via the Auth Admin API without hard-deleting the `auth.users` row while evidence references exist, and preserves `users.id` so `audit_logs` (`actor_id`, `actor_role`) and `moderation_reports` remain intact and attributable **[Recommended]**. Retention durations and post-anonymization cleanup of non-evidence tables (`user_preferences`, `notifications`, inactive social links) remain an **[Open Technical Detail]**.

---

## 6. Entity Relationship Descriptions

- `auth.users` (1) ↔ (1) `users` (1) ↔ (1) `user_preferences`
- `users` (M) ↔ (N) `roles` via `user_roles`
- `users` (1) → (M) `friend_requests` (`sender_id`, `receiver_id`); accepted requests create (1) `friendships` row
- `users` (1) → (M) `user_blocks` (`blocker_id`, `blocked_id`)
- `rooms` (1) → (M) `room_members`, `room_invitations`, `messages`, `game_sessions`
- `dm_conversations` (1) → (2) `dm_conversation_participants` and (1) → (M) `direct_messages` (1) → (M) `dm_message_deletions`
- `games` (1) → (M) `game_sessions` (1) → (M) `game_scores`

---

## 7. Module Ownership and Write Authority **[Recommended]**

- **Users Module**: `users`, `user_preferences`.
- **Social / Friends Module**: `friend_requests`, `friendships`, `user_blocks`.
- **Rooms Module**: `rooms`, `room_members`, `room_invitations`.
- **Messaging Module**: `messages`, `dm_conversations`, `dm_conversation_participants`, `direct_messages`, `dm_message_deletions`.
- **Notifications Module**: `notifications`.
- **Games Module**: `games` (catalog toggles via `Game Admin`), `game_sessions`, `game_scores`.
- **Moderation Module**: `moderation_reports`, `suspicious_activity_flags`, `users.status` / `users.suspended_until`.
- **Administration Module**: `roles`, `user_roles`, `audit_logs`.

---

## 8. Supabase Auth Integration **[Approved]**

- `auth.users` manages all passwords, OAuth identities, and JWT issuance.
- `users.id` is a `uuid` PK referencing `auth.users(id)`.
- No passwords or authentication secrets are ever stored in `users` or any application table.
- NestJS verifies the Supabase JWT and syncs/fetches the `users` row on login.

---

## 9. RLS and Authorization Design **[Approved]**

- **Service-Role Key**: Remains exclusively on the NestJS backend; never bundled into Flutter or React clients.
- **RLS Defense-in-Depth**: All application tables enable RLS so direct/anon access is strictly scoped to the authenticated `auth.uid()`.
- **Mandatory Backend Guards**: NestJS `JwtAuthGuard`, `AccountStatusGuard`, and `RolesGuard` remain mandatory on all REST endpoints and WebSocket gateways.

---

## 10. Friend Request and Friendship Lifecycle **[Approved]**

1. **Request**: User A sends a request → `friend_requests` row created with `status = 'pending'` (blocked if `user_blocks` exists in either direction).
   - **Reverse-Direction Pending Policy**: If A sends a request to B while B already has a `pending` request to A, the partial unique index on `(least(sender_id, receiver_id), greatest(sender_id, receiver_id)) WHERE status = 'pending'` prevents dual-pending rows, and the backend **rejects the new request with `409 Conflict`** while retaining B's existing pending request (prompting A to accept or reject B's request) **[Recommended]**.
2. **Accept**: User B accepts → within a single transaction, `friend_requests.status` updates to `'accepted'` and one canonical `friendships` row (`user_low_id < user_high_id`) is inserted.
3. **Reject / Cancel / Withdraw**: Updates `friend_requests.status` to `'rejected'`, `'cancelled'`, or `'withdrawn'`.
4. **Unfriend**: Deletes the corresponding `friendships` row.

---

## 11. Blocking Enforcement **[Approved]**

- **Bidirectional**: If A blocks B, `user_blocks` is checked in both directions before:
  - Creating `friend_requests`
  - Creating `dm_conversations` or sending `direct_messages`
  - Creating `room_invitations`
  - Delivering `notifications` or emitting DM/invite WebSocket events
- **History**: Existing `direct_messages` remain retained and **visible** in the conversation history after blocking (so neither user loses prior context, while new messages, conversation creation, invites, and friend requests are blocked) **[Approved & Recommended]**.
- **Race Condition & Concurrency Control**: Block creation, DM conversation creation, and DM sending must all acquire the **same deterministic transaction-scoped advisory lock** before inspecting `user_blocks`:
  1. **Deterministic Lock Identity**: Form the canonical sorted UUID pair `(low_id, high_id)` where `low_id = least(user_a, user_b)` and `high_id = greatest(user_a, user_b)`. Map the canonical string `"dm_block:" || low_id || ":" || high_id` deterministically to a 64-bit PostgreSQL advisory lock key (e.g., signed 64-bit hash key for `pg_advisory_xact_lock`).
  2. **Transaction Sequence**:
     - Acquire `pg_advisory_xact_lock` for the canonical pair first (consistent acquisition order across all transactions).
     - Inspect `user_blocks` in both directions.
     - Perform the permitted operation (insert `user_blocks`, create `dm_conversations` + participants, or insert `direct_messages`).
     - Commit the transaction (automatically releasing `pg_advisory_xact_lock`).
  - Because every competing operation acquires the identical deterministic lock before reading `user_blocks`, simultaneous block and DM operations serialize cleanly and cannot bypass the block **[Recommended]**.

---

## 12. Room and Membership Lifecycle **[Approved]**

- Rooms are created with `status = 'active'` and `max_participants` (target 8–20).
- Joining a room (`room_members`) uses **`SELECT ... FOR UPDATE` on the corresponding `rooms` row** as the definitive initial-release concurrency strategy. Within a single database transaction, the backend locks the `rooms` row, checks `rooms.status = 'active'`, counts active members (`left_at IS NULL`) against `max_participants`, inserts the `room_members` row if capacity permits, and commits **[Recommended]**.
- Leaving sets `left_at`; closing sets `rooms.status = 'closed'`.

---

## 13. Room Messaging **[Approved]**

- Room `messages` are stored separately from `direct_messages`.
- Sender must be an active member of `room_id` (`left_at IS NULL`).
- Soft-deleted via `deleted_at` to preserve moderation evidence.

---

## 14. Direct Messaging and Conversation Integrity **[Approved]**

- `dm_conversations` enforces `participant_low_id < participant_high_id` and `UNIQUE (participant_low_id, participant_high_id)`.
- **Atomic Creation & Database-Level 2-Participant Guarantee**: Creating a conversation inserts `dm_conversations` and **both** `dm_conversation_participants` rows in a single database transaction. To guarantee this invariant universally at the database level, use **deferred `CONSTRAINT TRIGGER`s** (evaluated at transaction commit) on **both** `dm_conversations` (after insert/update) and `dm_conversation_participants` (after insert/update/delete) that validate the final transaction state:
  - Rejects any `dm_conversations` row with 0, 1, or >2 rows in `dm_conversation_participants`.
  - Rejects any participant whose `user_id` does not match `participant_low_id` or `participant_high_id`.
  - Rejects any participant `DELETE` or `UPDATE` that would leave the conversation with fewer than 2 valid canonical participants **[Recommended]**.
- Both participants' existence, active account status, and absence of `user_blocks` are validated before message operations.

---

## 15. DM Deletion Behavior and Consistency **[Approved]**

- **Delete for me**: Inserts `(message_id, user_id)` into `dm_message_deletions`. Excluded from that user's REST history and unread counts; the other participant still sees the message.
- **Delete for everyone**: Allowed only for `sender_id` within the configurable backend time limit (initial default: **15 minutes**, enforced using backend server time). Sets `deleted_for_everyone_at` and `deleted_for_everyone_by` on `direct_messages`. Backend masks `content` in normal REST/WebSocket responses and emits `dm:message_deleted` to both participants.
- **Last Message Preview Consistency**: Do **not** store a single shared `last_message_preview` on `dm_conversations`, because "Delete for me" makes the latest visible message differ per participant. Instead, derive the latest visible message per user via query (or store per-user preview state on `dm_conversation_participants` if needed later) **[Approved]**.

---

## 16. Moderation, Evidence and Privacy **[Approved]**

- Moderators and admins **cannot** browse arbitrary private DM conversations; holding a `Moderator`, `User Admin`, or `Super Admin` role alone does **not** grant unrestricted DM access.
- **Case-Level Authorization**: Access to DM content requires (1) an authorized moderation role (`Moderator`, `User Admin`, or `Super Admin`), (2) a valid, active `moderation_reports` case referencing the `direct_message_id`, (3) strict scoping to the reported message and a bounded surrounding context window, and (4) mandatory `audit_logs` recording of the evidence access.
- Retained original content for `deleted_for_everyone` messages is preserved for moderation evidence and never exposed in normal client views.
- All moderation evidence access and enforcement actions are logged in `audit_logs` via backend-only insertion (with `UPDATE`/`DELETE` revoked for client and application backend roles). Even after account anonymization, `audit_logs.actor_id` and `actor_role` remain attributable to the retained anonymized `users.id`.

---

## 17. Notifications **[Approved]**

- Persistent notifications (friend requests, room invites, moderation notices) are stored in `notifications`.
- Real-time-only alerts (e.g., typing indicators, transient presence) are emitted via WebSockets without database persistence.

---

## 18. Games and Authoritative Scoring **[Approved]**

- `games.is_enabled` controls whether a mini-game can be started.
- `game_sessions` tracks active/completed rounds; `game_scores` stores only server-validated results computed by the NestJS Games Module.

---

## 19. Data Classification and Retention **[Approved]**

- **Persistent**: All 22 tables in Section 3.
- **Temporary In-Memory**: WebSocket socket-to-user maps, room presence, typing indicators, Flame game-loop state.
- **Deferred**: Redis (future multi-instance pub/sub, caching, distributed rate limiting).
- **Retention**: Soft deletion (`deleted_at`) for `users`, `rooms`, and room `messages`; `deleted_for_everyone_at` (plus `dm_message_deletions` for per-user hiding) for `direct_messages` (evidence preserved per moderation policy; indefinite retention is not assumed). `audit_logs` are append-only.

---

## 20. Indexing and Pagination Strategy **[Recommended]**

- Use keyset/cursor pagination on `idx_messages_room_created` `(room_id, created_at DESC)` for `messages` and `idx_dm_conv_created` `(conversation_id, created_at DESC)` for `direct_messages` (both explicitly indexed under Sections 4.11 and 4.15).
- Index foreign keys and filter columns (`status`, `is_read`, `left_at`) to avoid sequential scans.

---

## 21. Concurrency and Transaction Requirements **[Recommended]**

- **Atomic Room Join**: Lock the target `rooms` row with `SELECT ... FOR UPDATE`, verify `status = 'active'`, count active `room_members` (`left_at IS NULL`), and insert the new membership row all within the same transaction to enforce the 8–20 capacity limit (see Section 12).
- **Atomic Friend Acceptance**: Update `friend_requests` and insert `friendships` in one transaction.
- **Atomic DM Creation**: Insert `dm_conversations` and two `dm_conversation_participants` rows in one transaction.
- **Block vs. DM Race**: Block creation, DM conversation creation, and DM sending acquire the same deterministic transaction-scoped `pg_advisory_xact_lock` key derived from the canonical `(low_id, high_id)` pair before inspecting `user_blocks`, serializing concurrent attempts (see Section 11).

---

## 22. Risks, Unresolved Details and Future Considerations **[Open Technical Detail]**

1. Exact retention duration for soft-deleted `users`, `rooms`, `messages`, and `direct_messages` (moderation retention policy).
2. Exact configurable storage mechanism for the 15-minute "Delete for everyone" limit (environment variable vs. platform config table).
3. Whether `dm_conversation_participants` needs a denormalized `last_visible_message_id` for inbox performance at scale, or if deriving via indexed query is sufficient initially.
4. Exact Supabase RLS SQL expressions and `audit_logs` privilege revocation statements (to be authored in Phase 1 migrations).
5. Post-anonymization cleanup or retention policy for non-evidence user records (`user_preferences`, `notifications`, inactive social links).

---

## 23. Task 0.7 Acceptance-Criteria Mapping

> **Note:** This mapping evaluates logical design coverage against Task 0.7 acceptance criteria in `docs/phase-0-plan.md`. Items marked **Design Addressed** are specified at the logical database level; items with open Phase 1 implementation details are noted explicitly rather than marked complete.

| Criterion / Domain Requirement | `schema-design.md` Section(s) | Status & Notes |
| :--- | :--- | :--- |
| **Entity Modeling (All 22 Persistent Entities)** | Sections 3, 4 (4.1–4.22) | **Design Addressed** — All 22 entities (including `friendships`, `friend_requests`, `user_blocks`, `room_invitations`, `notifications`, `user_preferences`, and 1:1 DM entities) are modeled. |
| **Entity Relationships** | Sections 4, 6 | **Design Addressed** — 1:1, 1:M, and M:N relationships documented across all 22 tables. |
| **Primary & Foreign Keys (`ON DELETE` Lifecycle)** | Sections 4, 5 | **Design Addressed** — UUID/smallint/composite PKs, `ON DELETE RESTRICT` across core/evidence FKs, and `ON DELETE SET NULL` for optional nullable references (`assigned_by`, `reviewed_by`) specified; post-anonymization cleanup of non-evidence rows remains `[Open Technical Detail]`. |
| **Constraints (`UNIQUE`, `CHECK`, Triggers)** | Sections 4, 5, 14 | **Design Addressed** — `CHECK`, `UNIQUE`, partial unique indexes, and deferred `CONSTRAINT TRIGGER`s defined. |
| **Indexes & Pagination Strategy** | Sections 4, 20 | **Design Addressed** — Composite keyset-pagination indexes (`idx_messages_room_created`, `idx_dm_conv_created`) and lookup indexes (`idx_dm_deletions_user_msg`, etc.) specified. |
| **NestJS Module Ownership (Write Authority)** | Sections 3, 4, 7 | **Design Addressed** — Single owning module assigned for writes to each table. |
| **Authentication (`auth.users` ↔ `users` Linkage)** | Sections 4.1, 5, 8 | **Design Addressed** — `users.id` references `auth.users(id)` (`ON DELETE RESTRICT`); credentials remain exclusively in Supabase Auth. |
| **Row Level Security (RLS)** | Sections 4, 9 | **Design Addressed (Logical)** — Defense-in-depth RLS boundaries defined; *Gap*: exact SQL RLS expressions are deferred to Phase 1 migrations (Section 22). |
| **Authorization & No Client Privilege Escalation** | Sections 4.1, 4.3, 4.4, 4.16, 4.22, 9 | **Design Addressed** — Backend guards mandatory; no client writes to `user_roles`, `users.status`, `game_scores`, `dm_message_deletions`, or `audit_logs`. |
| **Friend Request Lifecycle** | Sections 4.5, 10 | **Design Addressed** — `pending`, `accepted`, `rejected`, `cancelled`, `withdrawn` states and reverse-direction `409 Conflict` policy defined. |
| **Friendship Lifecycle** | Sections 4.6, 10 | **Design Addressed** — Canonical single-row creation (`user_low_id < user_high_id`) on acceptance and deletion on unfriend. |
| **User Blocking & Bypass Prevention** | Sections 4.7, 11 | **Design Addressed** — Bidirectional `user_blocks` enforced across friend requests, DM creation/sending, room invites, notifications, and WebSockets; history remains visible. |
| **Room Capacity (8–20 Target & Atomic Join)** | Sections 4.8, 12, 21 | **Design Addressed** — `max_participants BETWEEN 2 AND 20` enforced via single-transaction `SELECT ... FOR UPDATE` on `rooms`, active membership count, and `room_members` insert. |
| **Host Integrity** | Sections 4.8, 4.9 | **Design Addressed** — Atomic transactions + partial unique host index + deferred `CONSTRAINT TRIGGER`s on both `rooms` and `room_members`. |
| **Room Messaging** | Sections 4.11, 13 | **Design Addressed** — Stored separately from DMs; requires active membership and uses `deleted_at` soft deletion. |
| **1:1 Direct Messaging & 2-Participant Invariant** | Sections 4.13, 4.14, 4.15, 14 | **Design Addressed** — Canonical ordered pair, immutable participants, deferred 2-participant `CONSTRAINT TRIGGER`s, and `BEFORE INSERT OR UPDATE` sender trigger. |
| **DM Deletion: Delete for Me** | Sections 4.16, 15 | **Design Addressed** — `dm_message_deletions` `(message_id, user_id)` PK, excluded from user history/unread counts, participant trigger + backend-only writes. |
| **DM Deletion: Delete for Everyone** | Sections 4.15, 15 | **Design Addressed** — Sender-only, 15-minute configurable limit, `deleted_for_everyone_at`/`by`, backend content masking, `dm:message_deleted`, derived per-user preview. |
| **Moderation Privacy & Case-Level Access** | Sections 4.15, 4.20, 16 | **Design Addressed** — No arbitrary DM browsing; case-level authorization with bounded context and `audit_logs` recording. |
| **Evidence Retention & Account Anonymization** | Sections 4.1, 5, 16, 19 | **Partial / Open Detail** — Soft deletion, anonymization, and `ON DELETE RESTRICT` specified; *Gap*: exact retention durations remain `[Open Technical Detail]` (Section 22). |
| **Audit Logs (Backend-Only & Append-Only)** | Sections 4.22, 16 | **Design Addressed (Logical)** — Backend-only insertion and `UPDATE`/`DELETE` revocation for client/backend roles defined; *Gap*: exact SQL grant/revocation statements deferred to Phase 1 (Section 22). |
| **Concurrency & Transaction Controls** | Sections 11, 12, 14, 21 | **Design Addressed** — Atomic room join, friend acceptance, DM creation, and deterministic `pg_advisory_xact_lock` on canonical `(low_id, high_id)` pair for block vs. DM races. |
| **Transient vs. Persistent vs. Deferred Data** | Sections 2, 17, 18, 19 | **Design Addressed** — PostgreSQL persistent tables separated from in-memory WebSocket/game-loop state and deferred Redis. |
| **Game Score Participation Auditability** | Sections 4.18, 4.19, 18 | **Open Detail** — Authoritative scoring is modeled; *Gap*: historical per-session participation auditability may require a `game_session_participants` table in Phase 1 (Section 4.19). |
