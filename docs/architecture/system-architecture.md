# PLAYSPACE System Architecture

> **Status:** Planned Architecture (Phase 0, Task 0.5)
> **Note:** This document describes the planned system architecture, design decisions, and target behaviors. No application code, database migrations, or performance benchmarks have been implemented or executed yet. Items requiring verification during implementation are explicitly noted.

---

## 1. Architecture Overview

PLAYSPACE is an all-in-one multiplayer social entertainment platform where users can join social rooms, communicate via real-time text and voice, and play 2D mini-games together.

The system is organized around a **modular monolith backend** supported by managed authentication, a relational database, and a dedicated real-time voice infrastructure:

- **User Application (`apps/user_app/`)**: A Flutter + Dart client (Android primary, Web secondary) that provides the social UI, room experience, text chat, voice controls, and embedded 2D mini-games powered by Flame.
- **Admin Control Center (`apps/admin_web/`)**: A separate React + TypeScript + Vite web application for platform administrators and moderators to manage users, rooms, mini-games, moderation reports, and platform analytics.
- **Backend (`backend/`)**: A NestJS + TypeScript modular monolith serving REST APIs and WebSocket gateways. It enforces business logic, authorization, server-authoritative game state, and issues short-lived LiveKit voice tokens.
- **Database (`database/`)**: Supabase PostgreSQL storing persistent user profiles, room metadata, messages, game sessions, moderation reports, and audit logs.
- **Authentication**: Supabase Auth handling user registration, login, session management, and JWT issuance.
- **Voice Service**: LiveKit + WebRTC handling real-time audio (and optional future video) media streams directly between clients and LiveKit media servers, without relaying media through the NestJS backend.
- **Real-Time Communication**: WebSockets (managed by NestJS) for room events, player presence, invitations, chat messages, and multiplayer game state synchronization.

---

## 2. System Architecture Diagram

```mermaid
flowchart TD
    UserApp["Flutter User App (Flutter, Dart, Flame)"]
    AdminWeb["React Admin Control Center (React, TypeScript, Vite)"]
    SupaAuth["Supabase Auth"]
    Backend["NestJS REST API and WebSocket Gateway"]
    SupaDB["Supabase PostgreSQL"]
    LiveKit["LiveKit Cloud"]
    Redis["Redis (Optional / Deferred)"]

    UserApp -->|"Authenticate"| SupaAuth
    AdminWeb -->|"Authenticate"| SupaAuth

    UserApp -->|"HTTPS REST + WSS WebSockets (Supabase JWT)"| Backend
    AdminWeb -->|"HTTPS REST (User JWT)"| Backend

    Backend -->|"Return short-lived LiveKit access token"| UserApp
    UserApp -->|"Direct WebRTC voice media (bypasses NestJS)"| LiveKit

    Backend -->|"Verify JWT"| SupaAuth
    Backend -->|"SQL queries (Service Role)"| SupaDB
    Backend -->|"Token issuance and participant management"| LiveKit
    Backend -.->|"Optional / deferred"| Redis
```

---

## 3. User Application Architecture

The User Application (`apps/user_app/`) is built with **Flutter + Dart**, targeting **Android as the primary platform** and **Web as the secondary platform**.

### Responsibilities
- **Authentication & Onboarding**: Integrates with Supabase Auth for registration, login, and session refresh.
- **Social & Room UI**: Displays lobbies, friend/room invitations, active room participants, and text chat.
- **Real-Time Sync**: Maintains a WebSocket connection to the NestJS backend for presence, chat, room state updates, and multiplayer game events.
- **Voice Integration**: Uses the LiveKit Flutter SDK to connect to LiveKit rooms using short-lived tokens obtained from the backend, handling microphone permissions, mute/unmute, and audio routing.
- **2D Mini-Games (Flame)**: Embeds the **Flame** game engine inside Flutter widgets for 2D mini-games. Flame handles the game loop, sprite rendering, input handling, and local visual interpolation, while the NestJS backend remains authoritative over game state and scores.

### Android-First & Web-Secondary Support
- **Android Primary**: Optimized for mobile touch controls, Android audio focus/permissions, and APK/AAB distribution.
- **Web Secondary**: Shares the same Dart codebase and Flame game logic, with responsive layout adaptations and browser WebRTC/audio permission handling. Web-specific constraints (e.g., browser autoplay policies for audio) will be verified during implementation.

---

## 4. Admin Control Center Architecture

The Admin Control Center (`apps/admin_web/`) is a **separate React + TypeScript + Vite** single-page application. Keeping it separate from the Flutter user app ensures clean separation of concerns, smaller bundle sizes, and tailored desktop-first workflows for administrators.

### Secure Communication
- Administrators authenticate through **Supabase Auth** using their normal user authentication session and JWT (never using Supabase service-role credentials, which remain exclusively on the trusted NestJS backend).
- All administrative requests are sent over HTTPS to dedicated `/api/v1/admin/*` endpoints on the NestJS backend, carrying the administrator's user JWT.
- The backend validates the JWT and checks the administrator's database-backed role and permissions before executing any administrative action.

### Core Management Capabilities
- **User Management**: View user profiles, inspect account status, and suspend or ban accounts.
- **Room Management**: View active rooms, inspect room metadata, and close/terminate rooms if necessary.
- **Game Management**: Enable or disable mini-games platform-wide (e.g., for maintenance or balancing).
- **Moderation**: Review player reports, inspect flagged messages or suspicious activity logs, and take enforcement actions.
- **Analytics & Platform Health**: View aggregated platform metrics (e.g., active users, active rooms, game session counts).

---

## 5. Backend Architecture

The backend (`backend/`) is built with **NestJS + TypeScript** using a **modular monolith** architecture.

### Why a Modular Monolith?
- **Simplicity & Speed**: Avoids the operational overhead, network latency, and deployment complexity of microservices for a student-led project.
- **Clean Boundaries**: NestJS modules enforce separation of concerns so individual domains can be extracted into separate services later if scale demands it.

### Logical Backend Modules
- **Auth Module**: Validates Supabase JWTs, extracts user identity, and enforces role-based access control (RBAC) guards.
- **Users Module**: Manages user profiles, preferences, and account status (active, suspended, banned).
- **Rooms Module**: Handles room creation, joining, leaving, capacity limits (target 8–20 participants), and room settings.
- **Voice Module**: Generates short-lived LiveKit access tokens for verified room members.
- **Messaging Module**: Handles room text chat persistence and real-time message broadcasting.
- **Games Module**: Manages mini-game catalogs (enabled/disabled state), game session lifecycle, server-authoritative state, and score validation.
- **Moderation Module**: Processes user reports, tracks suspicious activity flags, and enforces suspensions/bans.
- **Notifications Module**: Delivers room invitations and system alerts over WebSockets (and future push notifications if added).
- **Administration Module**: Exposes protected `/api/v1/admin/*` endpoints and records audit logs for sensitive actions.
- **Analytics Module**: Aggregates platform usage and game session metrics.

---

## 6. Database and Authentication

### Supabase PostgreSQL & Supabase Auth
- **Supabase Auth** manages user credentials, password hashing, email/OAuth flows, and issues signed JWTs.
- **Supabase PostgreSQL** stores all application data (profiles, roles, rooms, room_members, messages, game_sessions, moderation_reports, audit_logs).

### Request Authentication & RBAC
1. Client authenticates with Supabase Auth and receives a JWT.
2. Client sends the JWT in the `Authorization: Bearer <token>` header (REST) or connection handshake/auth payload (WebSockets).
3. NestJS verifies the JWT signature and expiration, then loads the user's role (e.g., `player`, `moderator`, `user_admin`, `game_admin`, `technical_admin`, `analyst`, `super_admin`) from PostgreSQL.
4. **Privilege Escalation Prevention**: Clients can **never** assign themselves administrative or moderator privileges. Role assignment is restricted to database-level seeding or `Super Admin` operations enforced on the backend.

### Row Level Security (RLS) & Supabase Credential Boundaries
- **Service-Role Key Protection**: Supabase service-role credentials **bypass Row Level Security**. These credentials must remain exclusively on the trusted NestJS backend (via secure server environment variables) and must **never** be bundled into the Flutter User App or React Admin Control Center.
- **RLS Defense-in-Depth**: Applicable tables in Supabase PostgreSQL should be protected with Row Level Security (RLS) policies so that any client-scoped or direct database access cannot bypass user-level or role-level isolation.
- **Mandatory Backend Authorization**: Even when RLS is enabled, backend authentication and authorization checks (JWT verification, account status checks, and RBAC guards) remain mandatory on all NestJS REST endpoints and WebSocket gateways.

---

## 7. Voice Communication

Voice communication is powered by **LiveKit + WebRTC**.

### How It Works
1. A user joins a PLAYSPACE room via the NestJS backend.
2. When the user requests to join voice, the client calls a backend endpoint (e.g., `POST /api/v1/rooms/:id/voice-token`).
3. The NestJS **Voice Module** verifies that the user is an active member of the room and is not banned or muted at the platform level.
4. The backend uses the LiveKit server SDK (with the LiveKit API key/secret stored securely on the backend) to issue a **short-lived LiveKit access token** scoped to that specific room and user identity.
5. The Flutter client uses this token to connect directly to the **LiveKit server** via WebRTC.

### Media Routing
- All audio/video media flows directly between clients and LiveKit infrastructure.
- The NestJS backend **never** relays WebRTC media streams, keeping backend CPU, memory, and bandwidth usage low.

---

## 8. Real-Time Multiplayer Architecture

Real-time multiplayer interactions are handled via **WebSockets** (NestJS Gateways).

### Responsibilities
- **Room Events**: Player joined, player left, host changed, room closed.
- **Player Presence**: Online/offline/in-game status within a room.
- **Invitations**: Real-time room invites sent to other online users.
- **Game Events & Synchronization**: Starting a game, player actions/inputs, state snapshots, and game-over results.

### Membership & Permission Validation
- WebSocket connections must authenticate using the user's Supabase JWT.
- Before subscribing a socket to a room channel or processing a room/game event, the backend verifies that the user is a valid member of that room.

### Server-Authoritative Game State
- Clients send **player inputs/actions** (e.g., move, jump, submit answer) rather than final scores.
- The NestJS **Games Module** validates actions, maintains the authoritative game state, and calculates/verifies final scores so clients cannot submit fabricated results.

---

## 9. Admin Security and Player Privacy

### Administrator Roles & Permissions
PLAYSPACE enforces **least-privilege access** across six distinct administrative roles. Sensitive operations are strictly authorized by NestJS backend guards—never merely hidden in the React Admin Control Center UI. Only **Super Admin** controls high-level role assignments and critical platform-wide settings.

| Role | Primary Scope | Permitted Actions | Restricted From |
| :--- | :--- | :--- | :--- |
| **Super Admin** | Full platform governance | All admin actions, assigning/revoking admin roles, critical platform-wide settings, viewing audit logs | — |
| **User Admin** | User lifecycle & accounts | View user profiles, suspend or ban/unban users, manage account status | Assigning admin roles, game config, platform-wide settings |
| **Game Admin** | Mini-game catalog & sessions | Enable/disable mini-games, manage game metadata/rules, inspect game session anomalies | User bans, admin role assignment, platform-wide settings |
| **Moderator** | Community safety & rooms | Review moderation reports, inspect flagged chat, mute/kick from rooms, issue temporary suspensions | Permanent bans, game toggles, role assignments, system settings |
| **Technical Admin** | System health & operations | View system diagnostics, service health, error logs, and room/voice operational metrics | Modifying user bans, altering admin roles, editing audit logs |
| **Analyst** | Read-only platform metrics | View aggregated analytics, user/room/game usage trends (read-only) | Any write/mutating actions (bans, game toggles, role changes, room closures) |

### Audit Logs & Integrity
- Every sensitive administrative action (e.g., user ban/suspension, room termination, game toggle, role change) is recorded in an `audit_logs` table containing: actor ID, actor role, action type, target ID, reason, and timestamp.
- **Access & Append-Only Safeguards**:
  - Ordinary users must never be able to write, modify, or delete audit records.
  - Administrative operations must create audit records exclusively through trusted NestJS backend logic.
  - Database permissions and RLS policies on `audit_logs` should be restricted to make records **append-only** for application roles (e.g., denying `UPDATE` and `DELETE` privileges), with exact database enforcement to be verified during schema implementation.

### Ban and Suspension Enforcement
When an administrator bans or suspends a user:
1. **Account Status Update**: NestJS updates the user's account status (`suspended` or `banned`) in PostgreSQL and records the action in `audit_logs`.
2. **Operation Rejection**: Subsequent protected REST API requests and WebSocket events from that user are rejected by backend auth/status guards.
3. **WebSocket Disconnection**: NestJS immediately disconnects any active WebSocket sessions belonging to the user.
4. **LiveKit Room Removal**: Where applicable, the backend uses trusted LiveKit server-side functionality (e.g., `removeParticipant`) to disconnect the user's active LiveKit session.
5. **Token Lifetime & Reconnection Controls**:
   - Removing a participant disconnects their active LiveKit session, but does **not** by itself permanently revoke an already-issued, unexpired token, which may still present a reconnection risk depending on LiveKit's token and room authorization behavior.
   - The backend must immediately stop issuing new voice tokens to suspended or banned users.
   - Short token lifetimes limit the remaining exposure window for any already-issued token.
   - During implementation, appropriate LiveKit server-side controls (such as participant permission revocation, room-level restrictions, or webhook/authorization checks) must be verified to prevent unauthorized reconnection.

### Player Privacy & Moderation
- **No Secret Voice Recording**: PLAYSPACE does **not** record private voice conversations.
- **Transparent Monitoring**: Moderation relies on user-submitted reports, server-side chat logs (for reported rooms/messages), and automated suspicious activity flags (e.g., abnormal score submissions or rapid spam) rather than covert surveillance.

---

## 10. Redis Strategy

- **Current Status**: **Deferred** until technically necessary.
- **Rationale**: For the initial target scale (8–20 participants per room on a single NestJS instance), in-memory state and PostgreSQL are sufficient and avoid extra infrastructure cost and complexity.
- **Future Triggers for Introducing Redis**:
  - Horizontal scaling of the NestJS backend across multiple instances (requiring a Redis adapter for WebSocket pub/sub).
  - High-frequency temporary presence or ephemeral game state caching.
  - Distributed rate limiting across multiple backend nodes.

---

## 11. Data Flow

### 1. User Registration and Login
1. User submits credentials in the Flutter app to Supabase Auth.
2. Supabase Auth creates/verifies the user and returns a JWT.
3. After successful Supabase authentication, the Flutter app calls `POST /api/v1/auth/sync` with a valid Supabase user JWT to create or synchronize the user's PostgreSQL profile; subsequent profile reads use `GET /api/v1/users/me` (also requiring a valid Supabase user JWT) to retrieve the authenticated user's existing profile.

### 2. Creating and Joining a Room
1. User sends `POST /api/v1/rooms` to NestJS with room settings.
2. Backend validates input, creates the room and membership record in PostgreSQL, and returns the room details.
3. Another user joins via `POST /api/v1/rooms/:id/join`; backend checks room capacity (8–20) and ban status, adds the member, and broadcasts a `room:player_joined` WebSocket event.

### 3. Joining Voice Communication
1. Room member requests `POST /api/v1/rooms/:id/voice-token`.
2. Backend verifies room membership and issues a short-lived LiveKit token.
3. Flutter app connects to LiveKit using the token and begins WebRTC audio streaming.

### 4. Sending Room Messages
1. User sends a message over WebSocket (or `POST /api/v1/rooms/:id/messages`).
2. Backend validates room membership, sanitizes/validates content, stores the message in PostgreSQL, and broadcasts `room:message` to all connected room members.

### 5. Starting and Playing a Mini-Game
1. Room host initiates a game session via `POST /api/v1/rooms/:id/games/sessions`.
2. Backend verifies the game is enabled, initializes a `game_session` in PostgreSQL, and broadcasts `game:started` to room members.
3. Flame renders the game locally and sends player inputs to the backend; the backend updates authoritative state, broadcasts state updates, and records validated final scores when the session ends.

### 6. Admin Suspending or Banning a User
1. Admin (`User Admin` or `Super Admin` for permanent bans; `Moderator` for temporary suspensions) submits a suspend/ban request from the React Admin Control Center to `POST /api/v1/admin/users/:id/suspend` (or `/ban`).
2. Backend verifies the admin's JWT and RBAC role, updates the user's status in PostgreSQL, and writes an append-only entry to `audit_logs`.
3. Backend disconnects active WebSocket sessions for that user and rejects all subsequent protected REST/WebSocket requests.
4. If the user is in an active voice room, the backend removes the participant from the LiveKit room via trusted server-side LiveKit APIs (mitigating the lifetime of already-issued short-lived LiveKit tokens).

### 7. Admin Enabling or Disabling a Game
1. Admin toggles a game's status via `PATCH /api/v1/admin/games/:id`.
2. Backend verifies admin role, updates the game's `is_enabled` flag in PostgreSQL, and logs the change in `audit_logs`.

---

## 12. Security, Reliability and Scalability

### Security
- **Input Validation**: Strict DTO validation (e.g., `class-validator` in NestJS) on all REST and WebSocket payloads.
- **Authorization**: Route-level and gateway-level guards checking JWT validity, user status (not banned), and RBAC roles.
- **Secrets Management**: `SUPABASE_SERVICE_ROLE_KEY` and LiveKit API secrets are backend-only environment variables. Supabase JWTs are verified by NestJS using the configured Supabase token-verification mechanism (such as its public signing keys/JWKS, where applicable). Supabase signing secrets or private signing keys must never be bundled into client applications or exposed unnecessarily.
- **Rate Limiting**: Basic request throttling on REST endpoints and WebSocket events to prevent spam and abuse.

### Reliability
- **Reconnect Handling**: Flutter client implements exponential backoff for WebSocket reconnection and re-syncs room/game state upon reconnecting.
- **Logging & Error Handling**: Structured backend logging and global exception filters to capture errors without leaking internal stack traces to clients.

### Scalability & Design Targets
- **Design Target**: **8–20 participants per room** for initial release.
- **Verification Note**: These capacity targets are architectural design goals. Actual throughput, WebSocket latency, and LiveKit bandwidth behavior under load have **not yet been tested** and must be benchmarked during implementation and testing phases.

---

## 13. Deployment Architecture

Designed for a **free-first, student-led** development approach, with awareness of free-tier limits:

- **User App (Android)**: Built as APK/AAB via Flutter and distributed via direct APK, Google Play Internal Testing, or GitHub Releases.
- **User App (Web)**: Built with `flutter build web` and hosted on a static hosting provider (e.g., Vercel, Netlify, or Cloudflare Pages).
- **Admin Control Center**: Built with Vite (`npm run build`) and hosted on static hosting (e.g., Vercel, Netlify, or Cloudflare Pages).
- **Backend (NestJS)**: Deployed as a containerized or Node.js service on a PaaS (e.g., Render, Railway, or Fly.io).
- **Database & Auth**: Hosted on **Supabase** (managed PostgreSQL + Auth).
- **Voice**: Hosted on **LiveKit Cloud** (or self-hosted LiveKit if needed later).

### Free-Tier Limitations & Future Costs
- Free tiers typically impose limits on active database connections, monthly bandwidth, concurrent LiveKit participants, and backend sleep/cold-start behavior.
- As user concurrency grows beyond free-tier quotas, paid tiers for backend hosting, Supabase, or LiveKit will be required.

---

## 14. Architecture Decisions and Deferred Work

### Key Technology Decisions
- **Flutter + Flame**: Single codebase for Android (primary) and Web (secondary) with native-like performance and built-in 2D game loop support.
- **React + TypeScript + Vite**: Fast, standard tooling for a desktop-oriented Admin Control Center.
- **NestJS Modular Monolith + Socket.IO**: Structured TypeScript backend with built-in WebSocket support (`@nestjs/platform-socket.io`) and clean module boundaries without microservice overhead.
- **Supabase (PostgreSQL + Auth)**: Eliminates custom auth/database hosting overhead during early phases.
- **LiveKit + WebRTC**: Offloads complex WebRTC media routing (SFU) from the application backend.

### Items Requiring Future Verification
- LiveKit Flutter SDK behavior on both Android and Web browsers (permissions, autoplay policies).
- Flame game loop synchronization latency with server-authoritative updates at 8–20 players per room.
- Concrete Phase 1 SQL migrations, indexes, and RLS policy definitions.
- CI/CD pipeline setup and environment variable management across hosting providers.
