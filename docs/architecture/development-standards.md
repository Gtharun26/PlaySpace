# PLAYSPACE Development Standards and Environment Configuration Plan

> **Status:** Planned Standards (Phase 0, Task 0.6)
> **Note:** This document defines proposed coding standards, API/WebSocket conventions, environment configuration rules, testing expectations, and Git workflows for PLAYSPACE. No application code, packages, linters, tests, or `.env` files have been implemented or installed yet. Items marked **[Approved]** reflect existing architectural decisions; items marked **[Recommended]** require approval before implementation begins.

---

## 1. Purpose and Scope

This document establishes consistent engineering standards and environment configuration practices across the PLAYSPACE monorepo:

- **User Application** (`apps/user_app/`): Flutter + Dart + Flame (Android primary, Web secondary)
- **Admin Control Center** (`apps/admin_web/`): React + TypeScript + Vite
- **Backend** (`backend/`): NestJS + TypeScript
- **Database & Auth** (`database/`): Supabase PostgreSQL + Supabase Auth

Its goals are to keep codebases maintainable for a student-led team, prevent secret leaks, ensure consistent API and real-time contracts, and define clear quality gates before code is merged.

---

## 2. Approved Technology Stack

The following stack is **[Approved]** per Phase 0 Task 0.5:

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

## 3. Coding Standards and Naming Conventions

### General Rules **[Recommended]**
- Use English for all identifiers, comments, commit messages, and documentation.
- Prefer explicit, descriptive names over abbreviations.
- Keep functions small, single-purpose, and shallowly nested; use early returns.
- Never duplicate business logic across modules; extract shared helpers.

### Per-Application Conventions **[Recommended]**

| Area | Flutter / Dart (`apps/user_app`) | React / TypeScript (`apps/admin_web`) | NestJS / TypeScript (`backend`) |
| :--- | :--- | :--- | :--- |
| **Files & Directories** | `snake_case.dart` | `PascalCase.tsx` for components, `camelCase.ts` for hooks/utils, `kebab-case` or `camelCase` folders | `kebab-case.<type>.ts` (e.g., `rooms.controller.ts`, `create-room.dto.ts`) |
| **Classes / Types / Interfaces** | `PascalCase` | `PascalCase` (avoid `I`-prefix on interfaces) | `PascalCase` (e.g., `RoomsService`, `RoomDto`) |
| **Variables & Functions** | `lowerCamelCase` | `camelCase` | `camelCase` |
| **Constants** | `lowerCamelCase` (Effective Dart) | `UPPER_SNAKE_CASE` for module-level constants | `UPPER_SNAKE_CASE` for constants/env keys |
| **Formatting & Linting** | `dart format`, `flutter analyze` (`flutter_lints`) | Prettier + ESLint (`@typescript-eslint`) | Prettier + ESLint (`@typescript-eslint`) |
| **Type Safety** | Sound null safety; avoid `dynamic` where typed models fit | `strict: true` in `tsconfig.json`; avoid `any` | `strict: true` in `tsconfig.json`; avoid `any` |

---

## 4. Flutter Project Organization and Code-Quality Practices

### Recommended Folder Structure (`apps/user_app/lib/`) **[Recommended]**
```text
lib/
├── core/               # Theme, constants, env config, error types, network/ws clients
├── features/           # Feature-first modules (auth, rooms, chat, voice, profile)
│   └── <feature>/
│       ├── data/       # Repositories, API data sources, DTOs
│       ├── domain/     # Entities and business rules
│       └── presentation/ # Screens, widgets, state controllers
├── games/              # Flame 2D mini-game implementations & shared game components
├── shared/             # Reusable UI widgets and utilities
└── main.dart
```

### Code-Quality Practices **[Recommended]**
- **State Management**: **Riverpod** is the **[Approved]** Flutter state-management solution.
- **Widget Composition**: Keep `build()` methods concise; extract complex subtrees into small `StatelessWidget` classes with `const` constructors where possible.
- **Flame Separation**: Keep Flame game loop, rendering, and input handling isolated inside `games/`. Mini-games send player actions to the backend and render authoritative state—never compute authoritative final scores locally.
- **Platform Awareness**: Guard Android-specific vs. Web-specific behavior (e.g., permissions, audio focus, browser autoplay) behind platform abstractions.
- **Resource Disposal**: Always dispose `TextEditingController`, `StreamSubscription`, WebSocket listeners, and LiveKit room listeners in `dispose()`.

---

## 5. React Project Organization and TypeScript Standards

### Recommended Folder Structure (`apps/admin_web/src/`) **[Recommended]**
```text
src/
├── api/                # Typed HTTP client & endpoint modules
├── components/         # Reusable UI components
├── features/           # Domain modules (users, rooms, games, moderation, analytics, audit-logs)
├── hooks/              # Custom React hooks
├── layouts/            # Admin shell, navigation, role-aware layout wrappers
├── pages/              # Route-level page components
├── routes/             # Router configuration & route guards
├── types/              # Shared TypeScript interfaces & API response types
└── main.tsx
```

### TypeScript & React Standards **[Recommended]**
- Enable `"strict": true` and `"noUncheckedIndexedAccess": true` in `tsconfig.json`.
- Use functional components and hooks exclusively; avoid class components.
- **Server-State & UI**: Use **TanStack Query** for server-state/data fetching and **Tailwind CSS + shadcn/ui** for UI components **[Approved]**, keeping data-fetching logic separated from presentational components.
- **Security Reminder**: Hiding UI controls based on admin role (`Super Admin`, `User Admin`, `Game Admin`, `Moderator`, `Technical Admin`, `Analyst`) is for UX only. All role checks must be enforced on the NestJS backend.

---

## 6. NestJS Conventions

### Module Organization (`backend/src/`) **[Recommended]**
Following the **[Approved]** modular monolith architecture, organize `backend/src/` into `common/`, `config/`, and domain modules (`auth`, `users`, `rooms`, `voice`, `messaging`, `games`, `moderation`, `notifications`, `administration`, `analytics`):

```text
src/
├── common/             # Global filters, interceptors, decorators, pipes, guards
├── config/             # Typed configuration & startup env validation
├── modules/
│   └── <domain>/
│       ├── dto/        # Request/response DTOs with class-validator decorators
│       ├── entities/   # Domain/database models
│       ├── <domain>.controller.ts
│       ├── <domain>.service.ts
│       ├── <domain>.gateway.ts   # Optional WebSocket gateway
│       └── <domain>.module.ts
└── main.ts
```

### Layer Responsibilities **[Recommended]**
- **Controllers**: Handle HTTP routing, parse/validate DTOs, delegate to services, and return formatted responses. No business logic or raw SQL in controllers.
- **Services**: Encapsulate business logic, enforce domain rules, interact with Supabase PostgreSQL, and record audit logs for sensitive admin actions.
- **DTOs & Validation**: Use `class-validator` and `class-transformer` with a global `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`).
- **Guards**:
  - `JwtAuthGuard`: Verifies Supabase JWT and attaches authenticated user context.
  - `AccountStatusGuard`: Rejects requests from `suspended` or `banned` accounts.
  - `RolesGuard`: Enforces least-privilege RBAC for the 6 admin roles (`Super Admin`, `User Admin`, `Game Admin`, `Moderator`, `Technical Admin`, `Analyst`).
- **Exception Handling**: Use NestJS built-in `HttpException` subclasses and a global `AllExceptionsFilter` to normalize error responses and prevent leaking stack traces or database internals to clients.

---

## 7. REST API Conventions

### Versioning & URL Structure **[Recommended]**
- All REST endpoints, including administrative endpoints, must use the `/api/v1` prefix. Administrative endpoints use `/api/v1/admin/*` (e.g., `/api/v1/rooms`, `/api/v1/admin/users`).
- Use lowercase `kebab-case` plural nouns for resource paths (e.g., `/api/v1/moderation-reports`, `/api/v1/audit-logs`).

### HTTP Methods & Status Codes **[Recommended]**
- `GET` → `200 OK` (read resource/list)
- `POST` → `201 Created` (create resource) or `200 OK` (action endpoints like `/voice-token`, `/ban`)
- `PATCH` → `200 OK` (partial update)
- `DELETE` → `200 OK` (when returning the standard JSON response envelope) or `204 No Content` (which must not contain a response body)
- Standard error codes: `400 Bad Request` (validation), `401 Unauthorized` (missing/invalid JWT), `403 Forbidden` (insufficient role or banned/suspended account), `404 Not Found`, `409 Conflict`, `429 Too Many Requests`, `500 Internal Server Error`.

### Consistent Response Structure **[Recommended]**

**Success Response:**
```json
{
  "success": true,
  "data": {},
  "meta": {
    "timestamp": "2026-12-13T10:00:00.000Z"
  }
}
```

**Error Response:**
```json
{
  "success": false,
  "error": {
    "code": "FORBIDDEN_ACTION",
    "message": "User account is suspended.",
    "details": []
  },
  "meta": {
    "timestamp": "2026-12-13T10:00:00.000Z",
    "path": "/api/v1/rooms"
  }
}
```

### Pagination & Filtering **[Recommended]**
- Use query parameters `page` (default `1`) and `limit` (default `20`, max `100`), plus optional `sortBy` and `sortOrder` (`asc` | `desc`).
- Include pagination metadata in `meta.pagination`: `{ "page": 1, "limit": 20, "totalItems": 120, "totalPages": 6 }`.

---

## 8. WebSocket Event Naming and Payload Conventions

### Adapter & Client **[Approved]**
- **Backend Adapter**: Socket.IO via `@nestjs/platform-socket.io`.
- **Flutter Client**: `socket_io_client`.

### Naming Convention **[Recommended]**
- Use `domain:action` in lowercase `snake_case`, clearly distinguishing **client commands** (requests sent by clients) from **server-generated events** (broadcasts emitted by the backend):
  - **Room**: `room:join`, `room:leave` (client commands); `room:player_joined`, `room:player_left`, `room:closed` (server events)
  - **Chat**: `chat:send` (client command); `chat:message` (server event)
  - **Presence & Invites**: `presence:update`, `invite:send` (client commands); `invite:received` (server event)
  - **Games**: `game:start`, `game:input` (client commands); `game:started`, `game:state`, `game:ended` (server events)
  - **System / Moderation**: `system:error`, `system:force_disconnect` (server events)

### Payload Structure **[Recommended]**
Every WebSocket message should use a consistent envelope:
```json
{
  "event": "room:player_joined",
  "data": {
    "roomId": "uuid",
    "userId": "uuid"
  },
  "meta": {
    "timestamp": "2026-12-13T10:00:00.000Z",
    "correlationId": "optional-uuid"
  }
}
```
- **Validation & Auth**: Validate JWT on socket handshake, verify room membership before subscribing or processing events, and validate payloads with DTOs (`WsException` on failure).

---

## 9. Environment Configuration

### Environments **[Recommended]**
- **`development`**: Local developer machines; verbose logging (`debug`), local/dev Supabase and LiveKit projects.
- **`testing`**: Automated CI/local test runs; isolated test database/mocks, deterministic config.
- **`production`**: Live hosted environment; `info`/`warn`/`error` logging, strict CORS, HTTPS/WSS only, production Supabase and LiveKit projects.

### Environment Variable Naming Conventions **[Recommended]**
- Use `UPPER_SNAKE_CASE`.
- **Backend (`backend/.env`)**: `NODE_ENV`, `PORT`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `CORS_ORIGINS`. JWT verification must use the Supabase project's actual signing configuration and compatible verification method—preferring published verification keys (e.g., JWKS) where applicable rather than assuming a shared JWT secret.
- **Admin Web (`apps/admin_web/.env`)**: Prefix all client-exposed Vite variables with `VITE_` (e.g., `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
- **Flutter User App (`apps/user_app/`)**: Pass non-secret runtime config via `--dart-define` or bundled config (e.g., `API_BASE_URL`, `WS_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `LIVEKIT_URL`). `--dart-define` and bundled Flutter configuration are **not** secure secret storage; only public configuration values may be distributed with Flutter applications.

### `.env.example` Usage **[Recommended]**
Backend and Admin Web should maintain committed `.env.example` files containing all required environment variable keys with placeholder values and never real secrets. Flutter should use a documented, approved non-secret configuration approach, such as `--dart-define` or a suitable configuration template. Do not require Flutter to maintain an `.env.example` file.

### Startup Configuration Validation **[Recommended]**
- The NestJS backend must validate all required environment variables at startup using **Zod** with `@nestjs/config` **[Approved]**. If any required variable is missing or malformed, the application must fail fast with a clear error before accepting traffic.

---

## 10. Secrets and Security

### Core Rules **[Approved & Recommended]**
- **Never Commit Real Secrets**: `.env`, `.env.*` (except `.env.example`), `*.pem`, `*.key`, `*.p12`, `*.jks`, and `*.keystore` must never be committed. The actual `.gitignore` patterns must be inspected and tested before implementation to verify that all secret and keystore files are properly excluded.
- **Publishable/Anon Keys vs. Service-Role Credentials**:
  - **Publishable / Anon Keys** (`SUPABASE_ANON_KEY`) may be included in client applications (Flutter and React), but require correctly configured Row Level Security (RLS) policies in Supabase PostgreSQL.
  - **Backend-Only Secrets**: `SUPABASE_SERVICE_ROLE_KEY` (which bypasses PostgreSQL RLS), `LIVEKIT_API_SECRET`, and any privileged database credentials must remain **exclusively** on the NestJS backend and must never be bundled into Flutter or React client applications.
- **Client-Side Environment Variables**: Only public/publishable values (such as `SUPABASE_URL`, `SUPABASE_ANON_KEY`, public API URLs, and `LIVEKIT_URL`) may be exposed to Flutter or React clients.

### Safe Handling of Android Signing Credentials **[Recommended]**
- Never commit Android release keystores (`.jks` / `.keystore`) or `key.properties` files to Git.
- Store release keystores locally in a secure, backed-up location outside the repository (or in encrypted CI/CD secrets such as GitHub Actions Secrets when building release AABs/APKs).
- Use debug signing only for local development builds.

---

## 11. Testing Standards

> **Note:** No test suites or packages are currently installed. The following standards define the planned testing strategy.

- **Unit Testing**: Test isolated business logic (NestJS services, Dart domain/utility logic, Flame pure-logic helpers, TypeScript utilities). Target high coverage on auth, RBAC, and game score validation.
- **Integration Testing**: Test NestJS module interactions with PostgreSQL/Supabase (or test database) and REST endpoint pipelines (guards, DTO validation, response formatting).
- **End-to-End (E2E) Testing**: Test critical user flows across the stack (auth → room join → chat → game session → score persistence; admin ban → WebSocket disconnect).
- **Flutter Widget Testing**: Verify UI rendering, form validation, state transitions, and user interactions using `WidgetTester`.
- **React Component Testing**: Verify Admin Control Center components, role-aware UI states, and form handling using **Vitest + React Testing Library** **[Approved]**.
- **API and WebSocket Testing**: Test REST endpoints (status codes, auth rejections, pagination) and WebSocket gateway events (handshake auth, room membership checks, server-authoritative game state) using **Jest + Supertest** **[Approved]**.
- **Regression Testing**: Require a regression test for every fixed bug before closing the issue, and run automated checks on pull requests before merging.

---

## 12. Git Workflow

### Branch Naming **[Recommended]**
Use `<type>/<short-kebab-description>`:
- `feat/room-creation-api`
- `fix/ws-reconnect-backoff`
- `docs/database-schema`
- `chore/setup-eslint`
- `test/games-score-validation`

Branching strategy **[Approved]**: Single protected `main` branch with `feat/*`, `fix/*`, `docs/*`, and `test/*` branches for individual tasks, merging reviewed changes into `main` (no separate `develop` branch for the initial solo-development workflow).

### Conventional Commits **[Recommended]**
Format: `<type>(<scope>): <short imperative summary>`
- Types: `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`, `ci`
- Scopes: `user-app`, `admin-web`, `backend`, `database`, `docs`, `infra`
- Example: `feat(backend): add short-lived LiveKit token endpoint`

### Code Review Expectations **[Recommended]**
- Support both **solo development** and **team development**:
  - Work on feature branches and merge into `main` via Pull Requests (or structured local/PR merges when working solo).
  - **Tests and secret checks are mandatory** before merging, regardless of team size.
  - **Peer review** (at least one reviewer) is required when another developer is available; when working solo with no second reviewer, complete a **self-review checklist** (verifying scope, tests, linting, and no leaked secrets) before merging.
- PRs should be small and focused, link to the relevant task/issue, and pass automated linting/tests once CI is configured.

### Safe Staging and Secret Checks **[Recommended]**
- Never run `git add -A` blindly without checking `git status` and `git diff --cached`.
- Verify no `.env`, keystore, or credential files are staged before committing.
- Consider adding a pre-commit hook or GitHub secret scanning once tooling is initialized.

---

## 13. Logging, Error Handling and Documentation Standards

### Logging **[Recommended]**
- Use structured JSON logging in NestJS production builds (with timestamp, log level, correlation/request ID, module name, and user ID when available).
- **Never log sensitive data**: Passwords, JWTs, `SUPABASE_SERVICE_ROLE_KEY`, `LIVEKIT_API_SECRET`, or full `Authorization` headers must be redacted or omitted.
- Avoid `print()` in Flutter production code (use a structured logger or `debugPrint` guarded by debug mode).

### Error Handling **[Recommended]**
- Backend: Catch and map errors via a global exception filter into the standard error JSON format; log unexpected `500` errors with stack traces server-side only.
- Clients (Flutter & React): Handle network timeouts, `401` token refresh/logout, `403` suspended/banned notices, and WebSocket disconnects gracefully with user-friendly messages.

### Documentation **[Recommended]**
- Document all public backend REST endpoints using **NestJS Swagger (`@nestjs/swagger`)** **[Approved]**.
- Keep `README.md`, `docs/architecture/`, and `database/documentation/` updated whenever architectural or schema changes occur.
- Write concise doc comments (`///` in Dart, JSDoc/TSDoc in TypeScript) for non-obvious public APIs and domain helpers.

---

## 14. Development, Testing and Production Readiness Checklist

### Development Readiness
- [ ] Suitable configuration examples or templates provided for `backend`, `apps/admin_web`, and `apps/user_app` according to each application's approved configuration approach (e.g., `.env.example` for Node/Vite apps; `--dart-define` or non-secret config templates for Flutter)
- [ ] Local environment configurations set up (untracked by Git) with dev-only, non-production credentials
- [ ] Linting, formatting, and strict TypeScript/Dart analysis passing

### Testing Readiness
- [ ] Unit, widget/component, and API/WebSocket tests written for new features
- [ ] Auth, RBAC, and server-authoritative game validation tests passing
- [ ] No hardcoded secrets or production endpoints in test configs

### Production Readiness
- [ ] All environment variables validated on NestJS startup
- [ ] `SUPABASE_SERVICE_ROLE_KEY` and `LIVEKIT_API_SECRET` stored strictly in server secrets
- [ ] HTTPS/WSS enforced; strict CORS origins configured
- [ ] Android release keystore stored outside Git and secured in CI/local vault
- [ ] Error handling, rate limiting, and structured logging verified
- [ ] RLS policies and `audit_logs` append-only permissions verified in Supabase PostgreSQL

---

## 15. Approved Phase 0 Technical Decisions **[Approved]**

All seven previously pending technical decision areas have been **approved** and no longer require approval:

1. **Flutter State Management**: **Riverpod** (`[Approved]`).
2. **React Server-State & UI Libraries**: **TanStack Query** and **Tailwind CSS + shadcn/ui** for `apps/admin_web` (`[Approved]`).
3. **WebSocket Adapter & Client**: **Socket.IO** (`@nestjs/platform-socket.io`) on NestJS and **`socket_io_client`** on Flutter (`[Approved]`).
4. **API Documentation Tooling**: **NestJS Swagger** (`@nestjs/swagger`) for OpenAPI documentation (`[Approved]`).
5. **Branching Model**: Single protected **`main`** branch with feature/fix/docs/test branches; no separate `develop` branch for initial solo-development workflow (`[Approved]`).
6. **Testing Frameworks**: **Vitest + React Testing Library** for `apps/admin_web` and **Jest + Supertest** for `backend` (`[Approved]`).
7. **Startup Env Validation Library**: **Zod** for NestJS environment configuration validation (`[Approved]`).
