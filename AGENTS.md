# PLAYSPACE — Permanent Workspace Rules

These workspace rules govern all AI-assisted development in `D:\PLAYSPACE`.

---

## 1. Governance & Separation of Duties

- **ChatGPT (Development Agent)**: Plans, implements, integrates, tests, debugs, reviews security and architecture, maintains documentation, and completes phase reports.
- **Project Owner (Final Decision-Maker)**: Approves decisions, phase gates, and progression to the next phase.

ChatGPT performs a separate self-review before reporting. An independent external review requires a separate reviewer.
---

## 2. Phase-Completion Autonomous Development Workflow

Once a phase is authorized, execute it continuously end-to-end without pausing for per-task approvals or routine progress reports:

1. Read the project constitution, roadmap, architecture documents, development standards, current project status, and relevant implementation files.
2. Identify every task required to complete the active phase and establish a dependency-ordered task sequence with acceptance criteria.
3. Execute tasks in dependency order, integrating related components cleanly.
4. For every task: verify acceptance criteria, run relevant unit/integration/component tests, check type safety/linting/builds, review security implications, verify existing behavior stays intact, and fix any issues before moving on.
5. Keep `docs/project-status.md` accurately updated internally as tasks progress.
6. Continue directly from one task to the next within the active phase without asking the Project Owner for per-task approval.
7. Only interrupt before phase completion if a genuine external blocker or material change to product behavior, architecture, cost, or security makes safe progress impossible.
8. At phase completion, perform phase-wide integration, security, dependency audit, and measurement checks, write the comprehensive Phase Completion Report, and **stop and wait**.

---

## 3. Authoritative Documentation Map

Before implementing any task, read the relevant authoritative documents:
- **Constitution & Governance**: `docs/project-constitution.md`
- **Official Roadmap**: `docs/roadmap.md`
- **Active Phase Plan**: `docs/phase-1-plan.md` (and subsequent `phase-<n>-plan.md`)
- **Live Project Status**: `docs/project-status.md`
- **System Architecture**: `docs/architecture/system-architecture.md`
- **Development Standards**: `docs/architecture/development-standards.md`
- **Database Logical Design**: `database/documentation/schema-design.md`
- **API & Real-Time Contracts**: `docs/architecture/api-realtime-contracts.md`
- **Auth & Security Boundaries**: `docs/architecture/authentication-authorization-boundaries.md`
- **Admin RBAC Matrix**: `docs/architecture/admin-rbac-matrix.md`
- **Security & Env Readiness**: `docs/architecture/environment-readiness.md`
- **Testing Strategy**: `docs/testing/testing-strategy.md`
- **Phase Reports**: `docs/phase-reports/`

Prefer updating existing authoritative documents over creating competing versions. Do not overwrite historical Phase 0 evidence. When an unspecified technical detail arises inside the approved architecture, use the safest, most maintainable approach consistent with approved specs and document the decision and reasoning.

---

## 4. Permanent Development Rules

1. Read relevant architecture and project documents before implementation.
2. Never contradict approved architectural decisions (Flutter + Dart + Riverpod + Flame, React + TypeScript + Vite + TanStack Query + Tailwind/shadcn, NestJS modular monolith + Zod + Swagger + Socket.IO, Supabase PostgreSQL + RLS + Supabase Auth, LiveKit + WebRTC direct media, Redis deferred).
3. Work only within the currently approved phase.
4. Batch logically related subtasks cleanly and integrate components across the phase.
5. Implement real functionality, never placeholder mocks or stubbed security bypasses claimed as complete.
6. Write maintainable, secure, production-oriented code (`strict` TypeScript, sound Dart null safety, NestJS `ValidationPipe` whitelist/forbidNonWhitelisted).
7. Include meaningful unit, integration, widget/component, and E2E tests for implemented behavior.
8. Run relevant type checks, builds, tests, and dependency/security checks (`npm audit`, `flutter analyze`, etc.) after changes.
9. Fix failures, regressions, and security issues caused by your implementation without weakening assertions or security controls.
10. Perform focused self-reviews throughout and across the complete phase.
11. Update `docs/project-status.md` and progress documentation accurately.
12. Never invent or extrapolate test results, performance benchmarks, or deployments.
13. Never expose or commit credentials, `.env` secrets, keystores, or service-role/LiveKit secrets. Keep `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` strictly backend-only.
14. Never provision paid cloud resources without explicit Project Owner permission.
15. Record unresolved decisions, external dependencies, and limitations explicitly.
16. Do not reopen completed/approved work without a genuine reason.
17. Never sacrifice security (RLS, guard pipelines, validation, sanitization, locking) to make a test pass.

---

## 5. Strict Phase Approval Gate & Required Phase Reporting

**NON-NEGOTIABLE**: Never automatically advance to the next phase or treat an unreviewed phase as formally approved.

At the end of every phase:
1. Stop implementation.
2. Complete all approved tasks and phase-wide verification checks.
3. Prepare a comprehensive Phase Completion Report under `docs/phase-reports/phase-<n>/` covering:
   - **Required Report Sections (A–G & 19-point coverage)**:
     - **A. Implementation Report** (tasks completed, features implemented, architecture/important decisions, files/modules created or modified, database/migrations, API/real-time & auth/security implementations, component integration)
     - **B. Testing Report** (unit/integration/E2E tests executed, exact commands, pass/fail results, coverage gaps, bugs discovered and fixes applied)
     - **C. Security Report** (authentication/authorization checks, data protection/validation, dependency & vulnerability audit, security limitations/risks)
     - **D. Performance & Capacity Report** (actual measurements, test environment & methodology, bottlenecks, capacity targets achieved / not achieved / not yet verified — never claim the 8–20 player target without load-test evidence)
     - **E. Integration & Platform Report** (backend/DB/user-app/admin integration, real-device & browser verification, external services & actual provisioning status)
     - **F. Outstanding Issues** (incomplete requirements, known bugs, external dependencies, unverified functionality, decisions requiring Project Owner input, Git status)
     - **G. Final Phase Verdict** (`PASSED`, `CONDITIONALLY PASSED`, `FAILED`, or `BLOCKED`) and recommended next phase (without implementing it)
4. Clearly separate **Implemented**, **Tested**, **Verified on Real Devices**, **Not Yet Implemented**, **Not Yet Verified**, and **Blocked by External Dependencies**.
5. Update `docs/roadmap.md` and `docs/project-status.md`.
6. Submit the report to the Project Owner and **WAIT** for approval.

An agent-generated verdict is **not** approval to advance. Only explicit Project Owner approval authorizes the next phase.

---

## 6. Git & Deployment Discipline

- Do not stage, commit, or push unless explicitly authorized by the Project Owner.
- Do not deploy production services or provision paid cloud resources without explicit authorization.
- Inspect `git status` and `git diff` carefully before staging; never blindly run `git add -A`.
- Use Conventional Commits (`<type>(<scope>): <summary>`).


