# PLAYSPACE

PLAYSPACE is a monorepo containing the user-facing application, admin web portal, backend services, database migrations, infrastructure configuration, and project documentation.

> **Project Status:** Phase 0 (Planning & Architecture) is **COMPLETED** (`21a1161`). **Phase 1 — Foundation & Core Backend** (`backend/`, `database/migrations/`, `apps/admin_web/`, `apps/user_app/`, CI gates) is implemented and under Phase 1 verification (live cloud Supabase/LiveKit provisioning and Phases 2–7 remain pending).

## Applications & Services

- **User Application (`apps/user_app/`)**: Cross-platform client built with Flutter, Dart, Riverpod, and Flame (Android primary, Web secondary).
- **Admin Application (`apps/admin_web/`)**: Web-based administration dashboard built with React, TypeScript, Vite, TanStack Query, and Tailwind CSS.
- **Backend (`backend/`)**: API and real-time service layer built with NestJS and TypeScript (Socket.IO, Zod, Swagger), enforcing server-authoritative multiplayer game logic.

## Approved Technology Stack

- **User Application**: Flutter + Dart + Riverpod (Android primary, Web secondary)
- **2D Mini-Games**: Flame (server-authoritative game state and scoring on NestJS)
- **Admin Application**: React + TypeScript + Vite + TanStack Query + Tailwind CSS + shadcn/ui
- **Backend**: NestJS + TypeScript (Socket.IO, `@nestjs/swagger`, Zod)
- **Database**: Supabase PostgreSQL + Row Level Security (RLS)
- **Authentication**: Supabase Auth
- **Voice**: LiveKit + WebRTC (direct media; backend-issued short-lived tokens)
- **Version Control**: Git + GitHub

## Repository Structure

- `apps/`: Client applications (`user_app`, `admin_web`)
- `backend/`: NestJS modular monolith backend application
- `database/`: Ordered PostgreSQL migrations (`migrations/`) and logical schema design (`documentation/`)
- `infrastructure/`: Deployment, containerization, and infrastructure-as-code configurations
- `docs/`: Constitution, roadmap, active phase plans, status, architecture specs, testing strategy, and phase reports
- `scripts/`: Utility, automation, and developer workflow scripts
