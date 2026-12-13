# PLAYSPACE — Phase 0 Master Plan

> **Status:** Active Planning Document (Phase 0)  
> **Workspace:** `D:\PLAYSPACE`  
> **Note:** This master plan tracks Phase 0 (Foundation, Architecture, and Readiness) for PLAYSPACE. Tasks 0.1–0.6 have been completed and passed. Remaining tasks (0.7–0.12) are `NOT STARTED` and define the documentation, design, and verification work required before Phase 1 implementation begins. No application code, database migrations, or packages have been created.

---

## 1. PLAYSPACE Vision and Approved Technology Stack

### Vision
PLAYSPACE is an all-in-one multiplayer social entertainment platform where users can create or join social rooms (target: 8–20 participants per room), communicate via real-time text chat and WebRTC voice, and play 2D mini-games together.

### Approved Technology Stack **[Approved]**
- **User Application**: Flutter + Dart (Android primary, Web secondary)
- **2D Mini-Games**: Flame (embedded in Flutter)
- **Admin Control Center**: React + TypeScript + Vite
- **Backend**: NestJS + TypeScript (modular monolith)
- **Database**: Supabase PostgreSQL (with Row Level Security)
- **Authentication**: Supabase Auth (JWT-based)
- **Voice Communication**: LiveKit + WebRTC (short-lived tokens issued by NestJS; direct client-to-LiveKit media)
- **Real-Time Communication**: WebSockets (managed by NestJS Gateways)
- **Caching / Pub-Sub**: Redis is **deferred** until technically necessary
- **Version Control**: Git + GitHub

---

## 2. Phase 0 Objectives and Prerequisites

### Objectives
- Establish a clean, version-controlled monorepo structure.
- Finalize the system architecture, development standards, data ownership, API/WebSocket contracts, security boundaries, and testing strategy before writing application code.
- Ensure all team/solo workflows, environment configuration templates, and readiness gates are documented and approved.

### Prerequisites
- Existing Git repository in `D:\PLAYSPACE`.
- Approved technology stack and modular monolith architecture.
- Reference documents:
  - `README.md`
  - `docs/architecture/system-architecture.md`
  - `docs/architecture/development-standards.md`

---

## 3. Phase 0 Progress Tracker

| Task | Title | Status | Dependencies |
| :--- | :--- | :--- | :--- |
| **0.1** | Workspace verification | `PASSED` | — |
| **0.2** | Monorepo architecture | `PASSED` | 0.1 |
| **0.3** | Admin technology selection | `PASSED` | 0.2 |
| **0.4** | Folder structure, README and .gitignore | `PASSED` | 0.2, 0.3 |
| **0.5** | System architecture design | `PASSED` | 0.4 |
| **0.6** | Development standards and environment configuration | `PASSED` | 0.5 |
| **0.7** | Database architecture and data ownership | `PASSED` | 0.5, 0.6 |
| **0.8** | API and real-time communication contracts | `PASSED` | 0.5, 0.6, 0.7 |
| **0.9** | Authentication and authorization boundaries | `PASSED` | 0.5, 0.6, 0.7 |
| **0.10** | Admin roles, permissions and responsibilities | `PASSED` | 0.5, 0.9 |
| **0.11** | Security and environment readiness | `PASSED` | 0.6, 0.7, 0.9, 0.10 |
| **0.12** | Testing strategy and Phase 0 readiness verification | `PASSED` | 0.7, 0.8, 0.9, 0.10, 0.11 |

---

## 4. Completed Tasks (0.1 – 0.12)

> **Overall Phase 0 Readiness Verdict:** `CONDITIONAL` — All Phase 0 planning/documentation tasks (0.1–0.12) are `PASSED`, while Phase 1 prerequisites (`P0-08`: Android `key.properties` `.gitignore` fix and unresolved implementation/tooling decisions) remain before coding begins.

- **Task 0.1 — Workspace verification (`PASSED`)**: Verified `D:\PLAYSPACE` and preserved `.git` configuration.
- **Task 0.2 — Monorepo architecture (`PASSED`)**: Approved monorepo layout housing `apps/user_app`, `apps/admin_web`, `backend`, `database`, `infrastructure`, `docs`, and `scripts`.
- **Task 0.3 — Admin technology selection (`PASSED`)**: Approved React + TypeScript + Vite as a separate Admin Control Center.
- **Task 0.4 — Folder structure, README and .gitignore (`PASSED`)**: Created directory tree, `.gitkeep` placeholders, `README.md`, and `.gitignore`.
- **Task 0.5 — System architecture design (`PASSED`)**: Created `docs/architecture/system-architecture.md` covering all 14 architectural sections, Mermaid diagram, 6-role RBAC, Supabase security boundaries, LiveKit token/media separation, and audit-log safeguards.
- **Task 0.6 — Development standards and environment configuration (`PASSED`)**: Created `docs/architecture/development-standards.md` covering coding standards, REST/WebSocket conventions, environment config, secrets handling, testing standards, and Git workflow.
- **Task 0.7 — Database architecture and data ownership (`PASSED`)**: Created `database/documentation/schema-design.md` with a logical database design covering all 22 persistent entities, relationships, keys, constraints, indexes, module ownership, RLS boundaries, authentication linkage, moderation, retention, and concurrency. (SQL migrations, application implementation, and database testing are not yet completed.)
- **Task 0.8 — API and real-time communication contracts (`PASSED`)**: Created `docs/architecture/api-realtime-contracts.md` defining `/api/v1` REST conventions (including `/api/v1/admin/*` reconciliation and full HTTP error mapping), WebSocket command/event contracts, DM and room contracts, server-authoritative game lifecycle, LiveKit token/media separation, and reliability/security controls. (Application implementation, DTOs, and runtime testing are not yet completed.)
- **Task 0.9 — Authentication and authorization boundaries (`PASSED`)**: Created `docs/architecture/authentication-authorization-boundaries.md` defining Supabase Auth/JWT validation, `POST /api/v1/auth/sync` bootstrap flow, local/global/forced logout revocation and durable worker recovery (`lease_fencing_token`, canonical per-user row `FOR SHARE`/`FOR UPDATE` locking, `iat <= tokens_valid_after_epoch`), `JwtAuthGuard`/`AccountStatusGuard`/`RolesGuard` enforcement, `aal2` MFA/fresh-auth rules, RLS/service-role/PostgreSQL boundaries, LiveKit eviction status separation, and planned security tests. (Application code, guards, and runtime tests remain pending for Phase 1.)
- **Task 0.10 — Admin roles, permissions and responsibilities (`PASSED`)**: Created `docs/architecture/admin-rbac-matrix.md` finalizing the 6-role RBAC matrix (`super_admin`, `user_admin`, `game_admin`, `moderator`, `technical_admin`, `analyst`), `/api/v1/admin/*` endpoint boundaries, `Moderator`-exclusive temporary suspension vs. `User Admin` permanent ban/lift rules, `Game Admin` vs. `Technical Admin` game recovery separation, anti-escalation & last-`super_admin` safeguards, `aal2`/step-up MFA, `audit_logs` action catalog, DM evidence privacy boundaries, and planned RBAC tests. (Application code, controllers, guards, and runtime tests remain pending for Phase 1.)
- **Task 0.11 — Security and environment readiness (`PASSED`)**: Created `docs/architecture/environment-readiness.md` completing the security architecture and trust-boundary specification, local/testing/staging/production separation, environment variable inventory and secret classifications, Android `key.properties` `.gitignore` gap identification as a Phase 1 prerequisite, Supabase Auth/JWT/MFA, PostgreSQL/RLS, NestJS, Flutter, React Admin, WebSocket, and LiveKit security requirements, incident response, backup/recovery, security risk register, Phase 1 prerequisites, and measurable future verification criteria (`SEC-01`–`SEC-06`). (Passed at the planning/documentation level only; application code, SQL migrations, security configurations, and runtime security tests remain pending for Phase 1.)
- **Task 0.12 — Testing strategy and Phase 0 readiness verification (`PASSED`)**: Created `docs/testing/testing-strategy.md` documenting the testing strategy, test evidence requirements, risk register, measurable Phase 0 readiness checklist (`P0-07` `PASSED` at the planning/documentation level; `P0-08` `CONDITIONAL — Phase 1 prerequisites` covering the Android `key.properties` `.gitignore` fix and unresolved implementation/tooling decisions), and the `PASSED`/`CONDITIONAL`/`NOT PASSED` verdict framework. (Planning/documentation completion only: zero application tests have been executed, and no application code, SQL migrations, test suites, or CI/CD pipelines have been implemented.)

---

## 5. Remaining Phase 0 Tasks (None — Phase 0 Planning Complete)

### Task 0.7 — Database Architecture and Data Ownership (`PASSED`)
- **Completion Note**: Logical database design completed in `database/documentation/schema-design.md`, covering all 22 persistent entities, relationships, keys, constraints, indexes, module ownership, RLS boundaries, authentication linkage, moderation, retention, and concurrency. SQL migrations, application implementation, and database testing remain pending for Phase 1.
- **Objective**: Design the logical Supabase PostgreSQL schema, table relationships, data ownership rules, and Row Level Security (RLS) strategy without writing executable SQL migrations yet.
- **Detailed Activities**:
  - Define core entities: `users` (profiles, preferences, & account status), `roles` / `user_roles`, `friendships` / `friend_requests`, `user_blocks`, `rooms`, `room_members`, `room_invitations`, `messages`, `notifications` (distinguishing persistent notifications from real-time-only alerts), `games`, `game_sessions`, `game_scores`, `moderation_reports`, `audit_logs`, and player presence / temporary room activity.
  - Specify social relationship & safety lifecycles:
    - **Friend request lifecycle**: `pending`, `accepted`, `rejected`, `cancelled`, and `withdrawn` states.
    - **Friendship lifecycle**: creation after acceptance and removal when unfriended.
    - **User blocking**: who blocks whom, persistence of the block, and restrictions on interactions.
    - **Enforcement rules**: blocked users must not bypass restrictions through friend requests, direct messaging, or room invitations.
    - Appropriate relationships, constraints (e.g., uniqueness, self-reference prevention), and indexes for these entities.
  - Classify each data category as:
    - **Persistent PostgreSQL data** (stored in Supabase PostgreSQL).
    - **Temporary in-memory state** (e.g., active WebSocket room presence or ephemeral game loop state on the single NestJS instance).
    - **Deferred infrastructure-dependent state** (such as future Redis usage for distributed presence or caching).
  - Explicitly document the relationship between Supabase `auth.users` and the application's user profile table (`users`), ensuring authentication credentials remain managed exclusively by Supabase Auth with no duplicated passwords or authentication secrets.
  - Document primary keys, foreign keys, indexes, and cascade/soft-delete rules.
  - Define data ownership (which NestJS module owns writes to each table).
  - Specify RLS policies for client-scoped access vs. backend service-role access, including append-only safeguards for `audit_logs`.
- **Expected Deliverables**:
  - `database/documentation/schema-design.md` (or equivalent design doc).
- **Verification & Acceptance Criteria**:
  - Every persistent entity required by `system-architecture.md` (including friendships, friend requests, user blocks, room invitations, persistent notifications, and user preferences) is modeled with clear relationships, constraints, indexes, and ownership.
  - Friend request, friendship, and user-blocking lifecycles and enforcement rules (preventing bypass via friend requests, direct messaging, or room invitations) are explicitly documented.
  - Transient in-memory state and deferred infrastructure-dependent state (e.g., player presence, temporary room activity, future Redis) are explicitly documented and separated from persistent PostgreSQL tables.
  - `auth.users` to application profile linkage is documented without duplicating credentials.
  - `audit_logs` has explicit append-only permission rules.
  - No privilege-escalation paths exist for client-side writes.
- **Dependencies**: Task 0.5, Task 0.6.

---

### Task 0.8 — API and Real-Time Communication Contracts (`PASSED`)
- **Completion Note**: API and real-time communication contracts completed in `docs/architecture/api-realtime-contracts.md`, reconciling `/api/v1/admin/*`, defining REST envelopes and HTTP `400`–`504` error mappings, WebSocket commands/events and multi-point authorization, DM/social/room/game/voice/notification contracts, and open Phase 1 implementation details. Application code, DTOs, and runtime tests remain pending for Phase 1.
- **Objective**: Define the complete `/api/v1` REST endpoint catalog and WebSocket command/event contracts for User App, Admin Control Center, and NestJS Backend.
- **Detailed Activities**:
  - Reconcile the `/admin/*` paths in `system-architecture.md` with the proposed `/api/v1/admin/*` API prefix in `development-standards.md`, and record the final decision explicitly in the API contract documentation.
  - Document REST endpoints for Auth sync, Users, Rooms, Voice token issuance, Messaging, Games, Moderation, and `/api/v1/admin/*`.
  - Document request/response DTO shapes, pagination parameters, and error codes per `development-standards.md`.
  - Document WebSocket client commands (`room:join`, `chat:send`, `game:input`, etc.) and server-generated events (`room:player_joined`, `chat:message`, `game:state`, etc.) with payload schemas.
- **Expected Deliverables**:
  - `docs/architecture/api-contracts.md`
  - `docs/architecture/websocket-contracts.md` (or combined contract specification).
- **Verification & Acceptance Criteria**:
  - All endpoints follow `/api/v1` and standard JSON response envelopes (`204 No Content` has no body).
  - WebSocket commands and server events are clearly separated and include room-membership validation rules.
- **Dependencies**: Task 0.5, Task 0.6, Task 0.7.

---

### Task 0.9 — Authentication and Authorization Boundaries (`PASSED`)
- **Completion Note**: Authentication and authorization boundaries completed and accepted in `docs/architecture/authentication-authorization-boundaries.md`, covering Supabase JWT validation, `email_confirmed_at` bootstrap sync, local/global/forced logout revocation and durable worker recovery (`lease_fencing_token`, canonical per-user row `FOR SHARE`/`FOR UPDATE` locking, valid numeric `iat <= tokens_valid_after_epoch`), `JwtAuthGuard` → `AccountStatusGuard` → `RolesGuard`, `aal2` MFA, RLS/service-role/PostgreSQL execution boundaries, LiveKit eviction status separation, and planned security tests. Application code, guards, and runtime tests remain pending for Phase 1.
- **Objective**: Specify exact JWT verification, session lifecycle, account-status enforcement, and RBAC guard behavior across Supabase Auth, NestJS, and clients.
- **Detailed Activities**:
  - Document Supabase Auth JWT verification flow in NestJS (using project signing configuration / published verification keys such as JWKS).
  - Define `JwtAuthGuard`, `AccountStatusGuard` (blocking `suspended`/`banned` users), and `RolesGuard` execution order.
  - Document WebSocket handshake authentication and mid-session disconnection on ban/suspension.
  - Document LiveKit short-lived token issuance, room-membership checks, and server-side participant removal on ban/suspension.
- **Expected Deliverables**:
  - `docs/architecture/authentication-authorization-boundaries.md`
- **Verification & Acceptance Criteria**:
  - Clear separation between publishable/anon keys and backend-only service-role/LiveKit secrets.
  - Explicit handling of already-issued LiveKit token lifetime/reconnection risks.
- **Dependencies**: Task 0.5, Task 0.6, Task 0.7.

---

### Task 0.10 — Admin Roles, Permissions and Responsibilities (`PASSED`)
- **Completion Note**: Admin RBAC specification completed and accepted in `docs/architecture/admin-rbac-matrix.md`, defining the 6 administrative roles, `/api/v1/admin/*` endpoint boundaries, `Moderator`-exclusive temporary suspension vs. `User Admin` permanent ban/lift authority, `Game Admin` vs. `Technical Admin` game recovery separation, last-`super_admin` and anti-escalation safeguards, non-endpoint internal force-revocation separation, `aal2`/step-up MFA rules, `audit_logs` catalog, DM privacy boundaries, and planned RBAC tests. Application code, guards, and runtime tests remain pending for Phase 1.
- **Objective**: Finalize the operational specification for the 6 administrative roles (`Super Admin`, `User Admin`, `Game Admin`, `Moderator`, `Technical Admin`, `Analyst`) and their workflows in `apps/admin_web`.
- **Detailed Activities**:
  - Map each role to exact `/api/v1/admin/*` endpoints and UI capabilities.
  - Define escalation workflows (e.g., Moderator temporary suspension vs. User Admin permanent ban).
  - Define audit-log event types and required metadata (actor ID, role, target ID, reason, timestamp).
- **Expected Deliverables**:
  - `docs/architecture/admin-rbac-matrix.md`
- **Verification & Acceptance Criteria**:
  - Least-privilege matrix matches `system-architecture.md` Section 9.
  - Only `Super Admin` can assign/revoke admin roles or modify critical platform settings.
  - Every sensitive admin action maps to an `audit_logs` entry.
- **Dependencies**: Task 0.5, Task 0.9.

---

### Task 0.12 — Testing Strategy and Phase 0 Readiness Verification (`PASSED`)
- **Completion Note**: Planning and documentation completed in `docs/testing/testing-strategy.md`, covering the testing strategy, test evidence requirements, risk register, measurable readiness checklist (`P0-07` `PASSED` at planning/documentation level; `P0-08` `CONDITIONAL — Phase 1 prerequisites` for the Android `key.properties` `.gitignore` fix and unresolved implementation/tooling decisions), and `PASSED`/`CONDITIONAL`/`NOT PASSED` verdict framework. Zero application tests have been executed, and no application code, SQL migrations, test suites, or CI/CD pipelines have been implemented.
- **Overall Phase 0 Readiness Verdict**: `CONDITIONAL` (all Phase 0 planning tasks 0.1–0.12 are complete; Phase 1 prerequisites remain).
- **Objective**: Define the concrete Phase 1 testing plan and perform a final Phase 0 gate review before initializing application codebases.
- **Detailed Activities**:
  - Define test scope, tools, and pass criteria for unit, integration, widget, component, API/WebSocket, and E2E tests.
  - Review all Phase 0 deliverables for consistency and completeness.
  - Produce the Phase 0 completion report and obtain sign-off on all pending decisions.
- **Expected Deliverables**:
  - `docs/testing/testing-strategy.md`
  - `docs/phase-reports/phase-0/phase-0-completion-report.md`
- **Verification & Acceptance Criteria**:
  - All Tasks 0.1–0.11 are `PASSED`.
  - All open decisions from `development-standards.md` Section 15 are resolved and approved.
  - Ready to begin Phase 1 (project initialization and core scaffolding).
- **Dependencies**: Task 0.7, Task 0.8, Task 0.9, Task 0.10, Task 0.11.

---

## 6. Decisions Still Requiring Approval

The following items from `docs/architecture/development-standards.md` (Section 15) remain **[Recommended]** and require explicit approval before Phase 1 implementation:

1. **Flutter State Management**: Riverpod vs. Bloc (or alternative).
2. **React Data Fetching & UI Libraries**: TanStack Query and UI component library for `apps/admin_web`.
3. **WebSocket Adapter**: Socket.IO (`@nestjs/platform-socket.io`) vs. native `ws` (`@nestjs/platform-ws`) and matching Flutter client package.
4. **API Documentation Tooling**: Adoption of `@nestjs/swagger` for OpenAPI generation.
5. **Branching Model**: Single `main` branch + feature branches vs. `main` + `develop`.
6. **Testing Frameworks**: Vitest + React Testing Library for `apps/admin_web` and Jest/Supertest for `backend`.
7. **Startup Env Validation Library**: `zod` vs. `Joi` for NestJS configuration validation.
