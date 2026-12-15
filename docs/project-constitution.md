# PLAYSPACE — Project Constitution & Engineering Governance

> **Status:** Active Governance Document (Updated for Phase-Level Autonomous Execution)
> **Effective Date:** 2026-12-14
> **Scope:** Applies permanently across all phases and applications in `D:\PLAYSPACE`.

---

## 1. Product Vision & Scope

**PLAYSPACE** is an all-in-one multiplayer social entertainment platform enabling users to:
- Create accounts and manage user profiles and preferences.
- Discover and connect with other users, manage friend requests and friendships, and block users safely.
- Create, discover, and join social rooms (design capacity target: **8–20 participants per room**; remains an **untested design target** until load-tested).
- Communicate via persistent room text chat and 1:1 direct messaging (with both "Delete for me" and configurable-window "Delete for everyone").
- Communicate via real-time WebRTC voice chat.
- Invite friends into rooms and receive real-time/persistent notifications.
- Play multiple 2D multiplayer mini-games without leaving their social room, compete, earn server-validated scores, and view leaderboards.

---

## 2. Approved Application & Platform Architecture

Do not substitute approved technologies without proposing the change and receiving explicit approval:

### 2.1 User Application (`apps/user_app/`)
- **Framework**: Flutter + Dart (Android primary, Web secondary).
- **State Management**: Riverpod.
- **2D Mini-Games**: Flame embedded inside Flutter (clients render and send player inputs only; never compute authoritative scores).
- **Voice SDK**: LiveKit Flutter SDK (direct client-to-LiveKit WebRTC media).
- **Real-Time Client**: `socket_io_client` (Socket.IO).
- **Security**: `flutter_secure_storage` (Android Keystore) for tokens; non-secret runtime config only (`--dart-define` / public template).

### 2.2 Admin Management Portal (`apps/admin_web/`)
- **Framework**: React + TypeScript + Vite (separate SPA from `apps/user_app`).
- **Libraries**: TanStack Query + Tailwind CSS + shadcn/ui; tested with Vitest + React Testing Library.
- **Six Least-Privilege Roles**: `super_admin`, `user_admin`, `game_admin`, `moderator`, `technical_admin`, `analyst`.
- **Enforcement**: UI role hiding is UX-only; all permissions are strictly enforced by NestJS backend guards (`JwtAuthGuard` → `AccountStatusGuard` → `RolesGuard`) with `aal2` MFA and step-up checks where required.

### 2.3 Backend & Infrastructure (`backend/`, `database/`)
- **Backend**: NestJS + TypeScript modular monolith (`/api/v1` REST, `/api/v1/admin/*` admin APIs, `@nestjs/swagger`, Zod env validation, `class-validator` strict `ValidationPipe`, Socket.IO WebSocket gateways).
- **Database**: Supabase PostgreSQL (22 logical persistent entities in [schema-design.md](file:///D:/PLAYSPACE/database/documentation/schema-design.md), Row Level Security defense-in-depth, direct transactional PostgreSQL connection for `FOR UPDATE`/`FOR SHARE` and `pg_advisory_xact_lock`, append-only `audit_logs`).
- **Authentication**: Supabase Auth (`auth.users`) as sole source of truth for credentials; passwords/auth secrets are never duplicated in application tables.
- **Voice**: LiveKit Cloud + WebRTC using short-lived tokens minted by NestJS (`POST /api/v1/rooms/:id/voice-token`); NestJS **never** relays WebRTC media.
- **Game Authority**: Server-authoritative multiplayer game state and score computation on NestJS.
- **Caching / Pub-Sub**: **Redis is deferred** until horizontal scaling technically requires it.
- **Version Control**: Git + GitHub (`main` protected branch + feature/fix/docs/test branches).

---

## 3. Authoritative Reference Documents

| Domain | Document |
| :--- | :--- |
| **Workspace Rules** | [AGENTS.md](file:///D:/PLAYSPACE/AGENTS.md) |
| **System Architecture** | [system-architecture.md](file:///D:/PLAYSPACE/docs/architecture/system-architecture.md) |
| **Development Standards** | [development-standards.md](file:///D:/PLAYSPACE/docs/architecture/development-standards.md) |
| **Logical Database Design** | [schema-design.md](file:///D:/PLAYSPACE/database/documentation/schema-design.md) |
| **API & Real-Time Contracts** | [api-realtime-contracts.md](file:///D:/PLAYSPACE/docs/architecture/api-realtime-contracts.md) |
| **Auth & Security Boundaries** | [authentication-authorization-boundaries.md](file:///D:/PLAYSPACE/docs/architecture/authentication-authorization-boundaries.md) |
| **Admin RBAC Matrix** | [admin-rbac-matrix.md](file:///D:/PLAYSPACE/docs/architecture/admin-rbac-matrix.md) |
| **Security & Env Readiness** | [environment-readiness.md](file:///D:/PLAYSPACE/docs/architecture/environment-readiness.md) |
| **Testing Strategy** | [testing-strategy.md](file:///D:/PLAYSPACE/docs/testing/testing-strategy.md) |
| **Official Roadmap** | [roadmap.md](file:///D:/PLAYSPACE/docs/roadmap.md) |
| **Active Phase Plan** | [phase-1-plan.md](file:///D:/PLAYSPACE/docs/phase-1-plan.md) |
| **Live Project Status** | [project-status.md](file:///D:/PLAYSPACE/docs/project-status.md) |

---

## 4. Non-Negotiable Governance & Phase-Level Workflow

1. **Role Separation**: ChatGPT plans, implements, integrates, tests, and reviews the entire active phase; the Project Owner makes final decisions and authorizes progression.
2. **Continuous Phase Execution**: Within an authorized phase, ChatGPT works continuously across all phase tasks without stopping for routine per-task approvals, verifying each task internally and keeping [project-status.md](file:///D:/PLAYSPACE/docs/project-status.md) updated.
3. **Material Clarification Rule**: If a decision materially alters product vision, architecture, cost, security, or approved requirements, record it and escalate only if it blocks safe completion; otherwise choose the safest solution aligned with approved specs and document the reasoning for phase review.
4. **Strict Phase Approval Gate**: At the end of every phase, ChatGPT stops implementation, executes phase-wide verification, produces the Phase Completion Report (Sections A–G covering all 19 reporting points), updates roadmap/status docs, and **waits** for ChatGPT's self-review and explicit Project Owner approval before beginning the next phase.
5. **Honest Evidence Standard**: Every report must separate **Implemented**, **Tested**, **Verified on Real Devices**, **Not Yet Implemented**, **Not Yet Verified**, and **Blocked by External Dependencies**, and never claim untested capacity targets.

