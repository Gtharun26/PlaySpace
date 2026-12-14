# PLAYSPACE

PLAYSPACE is a monorepo containing the user-facing application, admin web portal, backend services, database artifacts, infrastructure configuration, and project documentation.

> **Project Status:** PLAYSPACE is currently in its planning/foundation stage (Phase 0). Application code, database migrations, and runtime features have not yet been implemented.

## Applications & Services

- **User Application (`apps/user_app/`)**: Cross-platform client built with Flutter, Dart, and Flame (Android primary, Web secondary).
- **Admin Application (`apps/admin_web/`)**: Web-based administration dashboard built with React, TypeScript, and Vite.
- **Backend (`backend/`)**: API and real-time service layer built with NestJS and TypeScript, enforcing server-authoritative multiplayer game logic.

## Approved Technology Stack

- **User Application**: Flutter + Dart (Android primary, Web secondary)
- **2D Mini-Games**: Flame (server-authoritative game state and scoring on NestJS)
- **Admin Application**: React + TypeScript + Vite
- **Backend**: NestJS + TypeScript
- **Database**: Supabase PostgreSQL
- **Authentication**: Supabase Auth
- **Voice**: LiveKit + WebRTC
- **Version Control**: Git + GitHub

## Repository Structure

- `apps/`: Client applications (`user_app`, `admin_web`)
- `backend/`: NestJS backend application
- `database/`: Database migrations and schema documentation
- `infrastructure/`: Deployment, containerization, and infrastructure-as-code configurations
- `docs/`: Architecture, testing, and phase report documentation
- `scripts/`: Utility, automation, and developer workflow scripts
