# PLAYSPACE Admin Roles, Permissions and Responsibilities (`admin-rbac-matrix.md`)

> **Status:** Planned Administrative RBAC Specification (Phase 0, Task 0.10)
> **Note:** This is a design document only. No NestJS guards, `/api/v1/admin/*` controllers, React Admin UI routes, or SQL migrations have been implemented yet. Any endpoints or schema extensions not yet created in code are explicitly labeled **[Recommended / Proposed]**.
> **Legend:**
> - **[Approved]**: Decisions established in Tasks 0.1–0.9 or explicitly confirmed in Task 0.10 direction.
> - **[Recommended]**: Proposed operational, endpoint, or security design specifications for review.
> - **[Open Technical Detail]**: Implementation-stage verification or unresolved configuration decision.

---

## 1. Purpose, Scope and Architectural Alignment

This document defines the complete Role-Based Access Control (RBAC) specification for PLAYSPACE's six administrative roles across the **Admin Control Center** (`apps/admin_web/`, React + TypeScript + Vite) and the **NestJS Backend** (`backend/`, `/api/v1/admin/*`).

It aligns strictly with:
- [system-architecture.md](file:///D:/PLAYSPACE/docs/architecture/system-architecture.md) (Sections 4, 5, 6, 9, 11)
- [development-standards.md](file:///D:/PLAYSPACE/docs/architecture/development-standards.md) (Sections 5, 6, 7)
- [schema-design.md](file:///D:/PLAYSPACE/database/documentation/schema-design.md) (Sections 4.1, 4.3, 4.4, 4.8, 4.17–4.22, 16)
- [api-realtime-contracts.md](file:///D:/PLAYSPACE/docs/architecture/api-realtime-contracts.md) (Sections B, C, F)
- [authentication-authorization-boundaries.md](file:///D:/PLAYSPACE/docs/architecture/authentication-authorization-boundaries.md) (Sections A–G, I.5, I.6)

---

## 2. Administrative Roles and Non-Admin Separation **[Approved]**

### 2.1 Non-Admin Roles (Excluded from `/api/v1/admin/*`)
- **Regular User (`player`)**: Standard platform participant. Can manage own profile/preferences, social relationships, rooms, chat, DMs, mini-games, and submit `moderation_reports`. Has **zero** access to `/api/v1/admin/*`.
- **Room Host (`room_members.role = 'host'`)**: Room-scoped operational role bound to a single active room (`rooms.host_id`). Can start game sessions (`POST /api/v1/rooms/:id/games/sessions`), manage that room's settings, and transfer host ownership. **Grants zero platform-wide administrative privileges.**

### 2.2 The Six Administrative Roles
| Role (`roles.name`) | Primary Domain | Core Authority | Explicit Restrictions |
| :--- | :--- | :--- | :--- |
| **`super_admin` (Super Admin)** | Full Platform Governance | Exceptional platform-wide intervention; exclusive role assignment/revocation (`user_roles`); platform-wide room closure; critical platform settings; full `audit_logs` reads; break-glass governance. | Cannot bypass append-only `audit_logs` protections, browse unrestricted non-reported DMs without an active moderation case, or remove the last active `super_admin`. |
| **`user_admin` (User Admin)** | User Lifecycle & Accounts | View user profiles/account statuses; lift temporary suspensions (`suspended`); issue & lift permanent bans (`banned`) within authorized scope; review user-level reports/escalations. | **Cannot issue temporary suspensions**; cannot assign/revoke admin roles; cannot suspend/ban/alter any admin or `super_admin` account; cannot toggle games or modify platform settings. |
| **`game_admin` (Game Admin)** | Mini-Game Catalog & Gameplay Integrity | Enable/disable mini-games (`games.is_enabled`); manage game metadata/rules; inspect gameplay-related `suspicious_activity_flags`; abort active `game_sessions` for gameplay integrity or rule violations. | Cannot suspend/ban users; cannot mute/kick in rooms; cannot assign admin roles or edit critical platform settings. |
| **`moderator` (Moderator)** | Community Safety & Room Moderation | Review chat/social `moderation_reports` and chat/harassment/spam `suspicious_activity_flags`; inspect case-scoped reported chat/DM context; mute/kick participants in rooms; **exclusively** issue temporary suspensions (`suspended_until`). | Cannot issue permanent bans; cannot independently lift or extend suspensions; cannot force-close rooms; cannot alter admin accounts, toggle games, or assign roles. |
| **`technical_admin` (Technical Admin)** | System Health & Operational Recovery | View service health, diagnostics, operational logs, infrastructure metrics, and scoped operational `audit_logs` views; perform technical recovery for orphaned/technically stuck `game_sessions` (caused by infrastructure failures) and retry failed LiveKit evictions. | Cannot enforce gameplay rules or punish users (no mute/kick/suspend/ban); cannot modify `user_roles`; cannot read private messages or moderation DM evidence; cannot edit/delete `audit_logs`. |
| **`analyst` (Analyst)** | Read-Only Platform Analytics | View aggregated, non-PII/anonymized platform metrics (active users, room counts, game popularity, retention/session trends). | Strictly read-only: **zero** mutating actions, no user PII/account-status moderation, no private messages, no `audit_logs`, no operational recovery triggers. |

---

## 3. Detailed Role-vs-Capability Matrix **[Approved & Recommended]**

**Capability Legend:** `Y` = Permitted | `S` = Scoped / Conditional (see notes) | `N` = Denied

| Capability / Operation | Super Admin | User Admin | Game Admin | Moderator | Technical Admin | Analyst |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Read** User Profiles & Account Status | `Y` | `Y` | `N` | `S` (reported/case users) | `N` (aggregated/IDs only) | `N` (aggregated only) |
| **Read** Aggregated Platform Analytics | `Y` | `N` | `S` (game metrics) | `N` | `S` (system/ops metrics) | `Y` |
| **Read** Service Health & Diagnostics | `Y` | `N` | `N` | `N` | `Y` | `N` |
| **Read** Moderation Reports | `Y` | `Y` | `N` | `Y` | `N` | `N` |
| **Read** Case-Scoped Reported DM Evidence | `S` (active case + step-up) | `S` (active case + step-up) | `N` | `S` (active case + step-up) | `N` | `N` |
| **Read** Suspicious Activity Flags | `Y` | `S` (account flags) | `S` (gameplay/score flags) | `S` (chat/spam/social flags) | `N` | `N` |
| **Read** Audit Logs (`audit_logs`) | `Y` (step-up) | `N` | `N` | `N` | `S` (scoped ops views) | `N` |
| **Create / Update** Admin Role Assignments (`user_roles`) | `Y` (step-up) | `N` | `N` | `N` | `N` | `N` |
| **Delete / Revoke** Admin Role Assignments (`user_roles`) | `Y` (step-up) | `N` | `N` | `N` | `N` | `N` |
| **Create / Update** Critical Platform Settings | `Y` (step-up) | `N` | `N` | `N` | `N` | `N` |
| **Create / Update** Game Catalog & Rules (`games`) | `Y` | `N` | `Y` | `N` | `N` | `N` |
| **Approve / Resolve** Moderation Reports & Escalations | `Y` | `Y` (user/ban cases) | `N` | `S` (triage/temp action) | `N` | `N` |
| **Suspend** Ordinary Users (`suspended` + `suspended_until`) | `S` (exceptional intervention) | `N` | `N` | `Y` (exclusive ordinary issuer; temp only) | `N` | `N` |
| **Lift** Temporary Suspensions (Early Appeal/Restore) | `Y` | `Y` | `N` | `N` | `N` | `N` |
| **Ban / Unban** Ordinary Users (`banned`, permanent) | `Y` (step-up) | `Y` (step-up) | `N` | `N` | `N` | `N` |
| **Suspend / Ban / Alter** Admin or `super_admin` Accounts | `S` (peer/compromise guard; never last `super_admin`) | `N` | `N` | `N` | `N` | `N` |
| **Mute / Kick** Participants in Rooms | `Y` | `N` | `N` | `Y` | `N` | `N` |
| **Force-Close** Active Rooms (`rooms.status = 'closed'`) | `Y` | `N` | `N` | `N` | `N` | `N` |
| **Abort Game Session** (Gameplay Integrity / Rule Violation) | `S` (exceptional intervention) | `N` | `Y` | `N` | `N` | `N` |
| **Operational Recovery** (Orphaned/Tech-Stuck Games & LiveKit Retry) | `S` (exceptional intervention) | `N` | `N` | `N` | `Y` (non-punitive ops) | `N` |
| **Delete / Modify** `audit_logs` Records | `N` | `N` | `N` | `N` | `N` | `N` |

---

## 4. `/api/v1/admin/*` Endpoint Permission Boundaries **[Recommended / Proposed]**

> **Note:** The exact endpoints below are **proposed** contracts for Phase 1 implementation, aligned with `/api/v1/admin/*` from Task 0.8 (`api-realtime-contracts.md`). All routes require `JwtAuthGuard` → `AccountStatusGuard` → `RolesGuard`.

### 4.1 User & Role Administration
| Proposed Endpoint | Method | Permitted Roles | Auth / Lock Requirements |
| :--- | :--- | :--- | :--- |
| `/api/v1/admin/users` | `GET` | `super_admin`, `user_admin` | `aal2` |
| `/api/v1/admin/users/:id` | `GET` | `super_admin`, `user_admin`, `moderator` (case-scoped) | `aal2` |
| `/api/v1/admin/users/:id/suspend` | `POST` | `moderator` (exclusive ordinary issuer), `super_admin` (exceptional) | `aal2` + `FOR UPDATE` on canonical user row; `suspended_until` required; blocks admin targets for `moderator` |
| `/api/v1/admin/users/:id/unsuspend` | `POST` | `super_admin`, `user_admin` | `aal2` + `FOR UPDATE`; blocks admin targets for `user_admin` |
| `/api/v1/admin/users/:id/ban` | `POST` | `super_admin`, `user_admin` | `aal2` + **fresh auth** + `FOR UPDATE`; blocks admin targets for `user_admin` & last `super_admin` |
| `/api/v1/admin/users/:id/unban` | `POST` | `super_admin`, `user_admin` | `aal2` + **fresh auth** + `FOR UPDATE`; blocks admin targets for `user_admin` |
| `/api/v1/admin/users/:id/force-revoke` | `POST` | `super_admin` **only** | `aal2` + **fresh auth** + `FOR UPDATE` (external admin route; separate from internal security service) |
| `/api/v1/admin/users/:id/roles` | `PUT` / `POST` / `DELETE` | `super_admin` **only** | `aal2` + **fresh auth** + transactional lock protecting last `super_admin` & anti-self-promotion + `audit_logs` |

> **Internal Security Force-Revocation Workflow (Non-Endpoint)**: Automated compromise-detection or internal security workflows are **not** ordinary client-accessible `/api/v1/admin/*` HTTP callers. Internal backend security revocation executes strictly inside trusted NestJS service/worker context via the Task 0.9 durable 4-stage revocation pipeline (`revocation_in_progress`, `lease_fencing_token`, `tokens_valid_after`, WebSocket disconnect, Supabase Admin refresh-token revocation, `livekit_eviction_status`) and writes `audit_logs` under a dedicated internal security actor.

### 4.2 Rooms, Games & Moderation
| Proposed Endpoint | Method | Permitted Roles | Auth / Lock Requirements |
| :--- | :--- | :--- | :--- |
| `/api/v1/admin/rooms` | `GET` | `super_admin`, `moderator`, `technical_admin` (ops metadata only) | `aal2` |
| `/api/v1/admin/rooms/:id/participants/:userId/mute` | `POST` | `super_admin`, `moderator` | `aal2` + `audit_logs` |
| `/api/v1/admin/rooms/:id/participants/:userId/kick` | `POST` | `super_admin`, `moderator` | `aal2` + `audit_logs` |
| `/api/v1/admin/rooms/:id/close` | `POST` | `super_admin` **only** | `aal2` + `audit_logs` |
| `/api/v1/admin/games` | `GET` | `super_admin`, `game_admin` | `aal2` |
| `/api/v1/admin/games/:id` | `PATCH` | `super_admin`, `game_admin` (`is_enabled`, rules/metadata) | `aal2` + `audit_logs` |
| `/api/v1/admin/games/sessions/:id/abort-integrity` | `POST` | `game_admin`, `super_admin` (exceptional) | `aal2` + `audit_logs` (gameplay/rule-violation session termination) |
| `/api/v1/admin/moderation-reports` | `GET` | `super_admin`, `user_admin`, `moderator` | `aal2` |
| `/api/v1/admin/moderation-reports/:id/resolve` | `POST` | `super_admin`, `user_admin`, `moderator` (within action scope) | `aal2` + `audit_logs` |
| `/api/v1/admin/moderation-reports/:id/escalate` | `POST` | `moderator` (escalating to `user_admin`), `super_admin` | `aal2` + preserves report, evidence refs & audit trail |
| `/api/v1/admin/moderation-reports/:id/dm-evidence` | `GET` | `super_admin`, `user_admin`, `moderator` (active case required) | `aal2` + **fresh auth** + bounded context + mandatory `audit_logs` |
| `/api/v1/admin/suspicious-flags` | `GET` / `PATCH` | `super_admin`; `moderator` (chat/spam/social); `game_admin` (gameplay/score) | `aal2` + filtered by `flag_type` + `audit_logs` on status update |

### 4.3 Operations, Analytics, Settings & Audit Logs
| Proposed Endpoint | Method | Permitted Roles | Auth / Lock Requirements |
| :--- | :--- | :--- | :--- |
| `/api/v1/admin/health` & `/diagnostics` | `GET` | `super_admin`, `technical_admin` | `aal2` |
| `/api/v1/admin/operations/livekit-evictions/retry` | `POST` | `technical_admin`, `super_admin` (exceptional) | `aal2` + `audit_logs` (non-punitive recovery retry only) |
| `/api/v1/admin/operations/game-sessions/:id/recover` | `POST` | `technical_admin`, `super_admin` (exceptional) | `aal2` + `audit_logs` (orphaned/infra-stuck session recovery only) |
| `/api/v1/admin/analytics/overview` | `GET` | `super_admin`, `analyst`, `game_admin` (game slice), `technical_admin` (ops slice) | `aal2` (ordinary read-only aggregated data; no step-up) |
| `/api/v1/admin/settings` | `GET` / `PATCH` | `super_admin` **only** (critical platform-wide settings) | `aal2` + **fresh auth** on `PATCH` + `audit_logs` |
| `/api/v1/admin/audit-logs` | `GET` | `super_admin` (full); `technical_admin` (scoped operational logs only) | `aal2` + **fresh auth** for `super_admin` full/export reads |

---

## 5. Administrative Account Provisioning, MFA and Step-Up Auth **[Approved & Recommended]**

1. **No Public Admin Registration**: `POST /api/v1/auth/sync` creates `player` accounts only; clients cannot specify or self-assign roles **[Approved]**.
2. **Authorized Provisioning**: Admin accounts are provisioned by `Super Admin` assigning roles in `user_roles` (or initial DB seeding for the bootstrap `Super Admin`) **[Approved]**.
3. **Mandatory `aal2` MFA**: Every privileged administrative session accessing `/api/v1/admin/*` requires Supabase Auth MFA verification (`aal === 'aal2'`, distinguishing active session verification from mere factor enrollment per Task 0.9) **[Approved & Recommended]**.
4. **Fresh Authentication (Step-Up) vs. Ordinary Reads**:
   - *Ordinary Read-Only Access*: Aggregated `Analyst` metrics, `Technical Admin` service health/diagnostics, and standard report queues require `aal2` session assurance without repeated step-up prompts.
   - *Sensitive Reads & Mutations*: Assigning/revoking `user_roles`, permanent bans/unbans, `PATCH /api/v1/admin/settings`, forced security revocation, viewing case-scoped DM evidence, and full `audit_logs` reads/exports require **verified fresh authentication / MFA step-up** (exact Supabase Auth verification mechanism remains an **[Open Technical Detail]** from Task 0.9) **[Recommended]**.
5. **Break-Glass Recovery for `Super Admin`**: Emergency recovery (including when the sole active `Super Admin` is compromised or locked out) uses a documented offline break-glass procedure requiring multi-factor verification, out-of-band authorization, credential/session revocation via the Task 0.9 pipeline, and mandatory `audit_logs` recording—without granting any single administrator an unrestricted bypass of security controls **[Recommended & Open Technical Detail]**.

---

## 6. Escalation, Target Protection & Critical Settings Boundaries **[Approved & Recommended]**

### 6.1 Suspension & Escalation Workflow
- **Temporary Suspension (`Moderator` Exclusive Ordinary Authority)**: `Moderator` exclusively issues temporary suspensions (`users.status = 'suspended'` with a bounded `suspended_until` timestamp; maximum moderator suspension duration is an **[Open Technical Detail]**). **`User Admin` cannot issue temporary suspensions.** `Moderator` **cannot** extend an active suspension or lift it early. `Super Admin` retains exceptional platform-wide intervention authority only.
- **Escalation to `User Admin`**: When an offense warrants a permanent ban or review beyond a temporary suspension, `Moderator` invokes `POST /api/v1/admin/moderation-reports/:id/escalate`. The backend preserves the original `moderation_reports` row, evidence references, and `audit_logs` chain while queueing the case for `User Admin` (or `Super Admin`).
- **Lift / Permanent Ban (`User Admin` / `Super Admin`)**: Only `User Admin` (within authorized non-admin target scope) or `Super Admin` may lift a temporary suspension early (`/unsuspend`) or issue/lift a permanent ban (`/ban`, `/unban`).

### 6.2 Administrative Account Protection & Role Assignment Safeguards
- **`Moderator` and `User Admin` Target Guard**: Before executing `/suspend`, `/unsuspend`, `/ban`, or `/unban`, NestJS checks `user_roles` of the target `userId`. If the target holds **any** administrative role (`moderator`, `user_admin`, `game_admin`, `technical_admin`, `analyst`, or `super_admin`), requests from `Moderator` or `User Admin` are rejected with `403 FORBIDDEN_ACTION` (and `User Admin` can never modify `Super Admin` accounts).
- **Role Assignment Safeguards (`Super Admin` Exclusive)**:
  - *Anti-Self-Promotion*: Only `Super Admin` may assign or revoke `user_roles`; non-`super_admin` callers and `/api/v1/auth/sync` can never promote themselves or others.
  - *Last Active `Super Admin` Protection*: Role revocations, bans, suspensions, or deletions affecting a `super_admin` must execute inside a **serialized PostgreSQL transaction** (locking active `super_admin` `user_roles` / canonical `users` rows via `SELECT ... FOR UPDATE`) and **reject** any change that would leave zero active (`status = 'active' AND deleted_at IS NULL`) `super_admin` accounts.
  - *Self-Revocation & Concurrent Changes*: A `Super Admin` cannot revoke their own `super_admin` role via ordinary self-service endpoints if doing so would violate last-`super_admin` protection (peer `Super Admin` execution is recommended for `super_admin` role changes); transactional locking prevents concurrent role changes from racing past the minimum-`super_admin` invariant, and every change writes to `audit_logs`.
- **Compromised `Super Admin` & Admin Account Recovery**: If a peer active `Super Admin` exists, they (with `aal2` + fresh step-up auth) revoke the compromised admin's `user_roles` and trigger forced revocation (`POST /api/v1/admin/users/:id/force-revoke` or the internal backend security compromise-revocation workflow), recording full audit metadata. If the sole active `Super Admin` is compromised, recovery must follow the documented break-glass procedure in Section 5 — Administrative Account Provisioning, MFA and Step-Up Auth without allowing any unrestricted control bypass.

### 6.3 Critical Platform Settings vs. Game Configuration
- **Critical Platform Settings (`Super Admin` Only)**: Global maintenance mode, global rate limits, the configurable DM "Delete for everyone" time window (initial default: 15 minutes), and global security/product feature toggles. *(Proposed persistence in a future `platform_settings` table or versioned config is an **[Open Technical Detail]**—not yet an entity in `schema-design.md`.)*
- **Game Configuration (`Game Admin` / `Super Admin`)**: Enabling/disabling individual mini-games (`games.is_enabled`), `min_players`/`max_players`, and game-specific metadata/rules.

---

## 7. Admin Control Center (`apps/admin_web`) Security Boundaries **[Approved]**

- **Separate SPA**: `apps/admin_web` is deployed separately from `apps/user_app` so admin workflows and bundles stay isolated.
- **UI Gating Is UX-Only**: React route guards and hidden buttons prevent accidental misuse by authorized staff, **not** malicious access. Every security boundary is enforced by NestJS (`JwtAuthGuard` → `AccountStatusGuard` → `RolesGuard` + `FOR SHARE`/`FOR UPDATE` locking).
- **No Backend Secrets**: `apps/admin_web` holds only public `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY`; never `SUPABASE_SERVICE_ROLE_KEY` or `LIVEKIT_API_SECRET`.
- **Web Token Storage**: Follows the Task 0.9 Web token storage / BFF evaluation (**[Open Technical Detail]**).

---

## 8. Audit Logging Specification (`audit_logs`) **[Approved & Recommended]**

Aligned with `schema-design.md` Section 4.22:
- **Backend-Only & Append-Only**: Client roles (`anon`, `authenticated`) have zero privileges on `audit_logs`. Application backend roles have `INSERT` and restricted `SELECT` only (`UPDATE` and `DELETE` revoked).
- **Mandatory Fields**: Every sensitive administrative or operational recovery action writes: `actor_id`, `actor_role`, `action_type`, `target_type`, `target_id`, `reason`, `metadata` (JSONB), and `created_at`.
- **Proposed `action_type` Catalog** **[Recommended]**:
  - User lifecycle: `USER_SUSPENDED`, `USER_UNSUSPENDED`, `USER_BANNED`, `USER_UNBANNED`, `USER_FORCE_REVOKED` (metadata includes `revocation_operation_id`, `auth_revocation_status`, `livekit_eviction_status`).
  - Roles & Settings: `ADMIN_ROLE_ASSIGNED`, `ADMIN_ROLE_REVOKED`, `PLATFORM_SETTING_UPDATED` (record old/new non-secret setting values).
  - Rooms & Games: `ROOM_PARTICIPANT_MUTED`, `ROOM_PARTICIPANT_KICKED`, `ROOM_FORCE_CLOSED`, `GAME_TOGGLED`, `GAME_RULES_UPDATED`, `GAME_SESSION_RULE_ABORTED`, `GAME_SESSION_TECH_RECOVERED`.
  - Moderation & Ops: `REPORT_ESCALATED`, `REPORT_RESOLVED`, `DM_EVIDENCE_ACCESSED` (case ID + message ID scope), `SUSPICIOUS_FLAG_REVIEWED`, `LIVEKIT_EVICTION_RETRIED`.
- **Privacy Redaction in Audit Logs**: Never log raw passwords, JWTs, API secrets, or full unredacted private DM conversations inside `audit_logs.metadata`.
- **Audit Read Access**: Full audit queries restricted to `Super Admin` (with `aal2` + fresh auth); `Technical Admin` may view only scoped non-PII operational/recovery events (`LIVEKIT_EVICTION_RETRIED`, `GAME_SESSION_TECH_RECOVERED`, system error summaries).

---

## 9. Moderation Evidence Access and DM Privacy Boundaries **[Approved]**

- **No Arbitrary DM Browsing**: No administrative role—including `Super Admin`—can browse arbitrary private `dm_conversations` or `direct_messages`.
- **Case-Level Authorization**: Accessing `/api/v1/admin/moderation-reports/:id/dm-evidence` requires:
  1. Role in `{moderator, user_admin, super_admin}` with `aal2` + fresh step-up auth.
  2. An active `moderation_reports` record referencing a `direct_message_id`.
  3. Strict scoping to the reported `direct_message_id` and a bounded surrounding message context window (masking unrelated conversations).
  4. Mandatory `DM_EVIDENCE_ACCESSED` entry in `audit_logs`.
- **Suspicious Activity Flags Scoping**: `suspicious_activity_flags` has zero direct client access (`schema-design.md` §4.21). NestJS enforces `flag_type` filtering: `Moderator` views chat/spam/harassment/social flags; `Game Admin` views gameplay/abnormal-score flags; `Super Admin` may view all flag types.

---

## 10. Planned RBAC & Security Verification Tests **[Recommended]**

> **Note:** Planned tests only—no application code or test suites exist yet.

1. **Role Matrix Enforcement**: Verify every `/api/v1/admin/*` endpoint rejects `player`, `Room Host`, and each unauthorized admin role with `403 FORBIDDEN_ACTION`.
2. **Privilege Escalation, Role Safeguards & Target Protection**: Verify `Moderator` and `User Admin` cannot suspend/ban/alter any admin or `super_admin` account, non-`super_admin` callers cannot self-promote or modify `user_roles`, concurrent role revocations cannot remove the last active `super_admin`, and self-revocation of the last `super_admin` is blocked.
3. **Role Boundary Limits (`Moderator`, `User Admin`, `Game Admin`, `Technical Admin`)**: Verify `User Admin` cannot issue temporary suspensions; `Moderator` cannot issue permanent bans, lift/extend suspensions, or force-close rooms; `Game Admin` cannot perform infrastructure recovery; `Technical Admin` cannot abort sessions for rule violations or punish users; and internal security force-revocation workflows are not exposed as unauthenticated or non-`super_admin` HTTP routes.
4. **MFA (`aal2`) & Step-Up Auth**: Verify `aal1` admin sessions are rejected at `/api/v1/admin/*`, and sensitive mutations/reads reject stale step-up challenges.
5. **Audit Integrity**: Verify all sensitive admin actions and `Technical Admin` recovery retries create `audit_logs` records with required metadata, and verify `UPDATE`/`DELETE` on `audit_logs` fail for client and backend application roles.
6. **DM Privacy & Flag Scoping**: Verify `Moderator`/`User Admin`/`Super Admin` cannot access DMs without an active `moderation_reports` case, `Technical Admin`/`Analyst`/`Game Admin` cannot read DM evidence, and `suspicious_activity_flags` filters strictly by `flag_type`.
7. **Escalation Trail**: Verify `Moderator` → `User Admin` report escalation preserves original report, evidence references, and audit history.

---

## 11. Open Technical Decisions & Verification Items **[Open Technical Detail]**

1. **Moderator Temporary Suspension Cap**: Maximum duration allowed for a `Moderator`-issued temporary suspension before requiring `User Admin` escalation.
2. **Critical Platform Settings Storage**: Whether global settings (maintenance mode, rate limits, 15-minute DM deletion window) reside in a future Phase 1 `platform_settings` table or managed environment/config store.
3. **`Technical Admin` Audit View Scope**: Exact `action_type` allowlist visible to `Technical Admin` in scoped operational audit queries.
4. **`suspicious_activity_flags.flag_type` Taxonomy**: Exact enum/string catalog mapping each `flag_type` to `Moderator` vs. `Game Admin`.
5. **DM Evidence Context Window Size**: Exact number of surrounding messages (`±N` messages) returned alongside a reported `direct_message_id`.
6. **Fresh Authentication (`step-up`) & `aal2` Implementation**: Inherited from Task 0.9 for Phase 1 Supabase Auth verification.
7. **Break-Glass `Super Admin` Recovery Runbook**: Exact offline storage, multi-person verification, and activation steps when the sole active `Super Admin` is compromised or locked out.
