export type RoleName =
  | 'player'
  | 'moderator'
  | 'user_admin'
  | 'game_admin'
  | 'technical_admin'
  | 'analyst'
  | 'super_admin';

export type AdminRole = Exclude<RoleName, 'player'>;

export const ADMIN_ROLES: readonly AdminRole[] = [
  'super_admin',
  'user_admin',
  'game_admin',
  'moderator',
  'technical_admin',
  'analyst',
] as const;

export interface AdminNavItem {
  id: string;
  label: string;
  description: string;
  allowedRoles: readonly AdminRole[];
  phaseStatus: 'Phase 1 Core' | 'Phase 5 Target';
}

export const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = [
  {
    id: 'overview',
    label: 'Control Overview',
    description: 'Authenticated identity, MFA assurance, and backend health',
    allowedRoles: ADMIN_ROLES,
    phaseStatus: 'Phase 1 Core',
  },
  {
    id: 'users',
    label: 'User Accounts',
    description: 'User profiles, suspension lifts, and permanent ban workflows',
    allowedRoles: ['super_admin', 'user_admin', 'moderator'],
    phaseStatus: 'Phase 5 Target',
  },
  {
    id: 'moderation',
    label: 'Moderation & Reports',
    description: 'Reports, temporary suspensions, escalations, and flagged cases',
    allowedRoles: ['super_admin', 'user_admin', 'moderator'],
    phaseStatus: 'Phase 5 Target',
  },
  {
    id: 'rooms',
    label: 'Rooms & Safety',
    description: 'Active rooms, mute/kick moderation, and Super Admin closures',
    allowedRoles: ['super_admin', 'moderator', 'technical_admin'],
    phaseStatus: 'Phase 5 Target',
  },
  {
    id: 'games',
    label: 'Mini-Games & Integrity',
    description: 'Enable/disable games, metadata, and gameplay integrity aborts',
    allowedRoles: ['super_admin', 'game_admin'],
    phaseStatus: 'Phase 5 Target',
  },
  {
    id: 'operations',
    label: 'Operations & Recovery',
    description: 'Service diagnostics, orphaned game recovery, and LiveKit retries',
    allowedRoles: ['super_admin', 'technical_admin'],
    phaseStatus: 'Phase 5 Target',
  },
  {
    id: 'analytics',
    label: 'Platform Analytics',
    description: 'Read-only aggregated platform, game, and operational metrics',
    allowedRoles: ['super_admin', 'analyst', 'game_admin', 'technical_admin'],
    phaseStatus: 'Phase 5 Target',
  },
  {
    id: 'audit',
    label: 'Audit Logs & Settings',
    description: 'Append-only audit trail, role assignments, and platform settings',
    allowedRoles: ['super_admin', 'technical_admin'],
    phaseStatus: 'Phase 5 Target',
  },
] as const;

export interface UserProfile {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  status: 'active' | 'suspended' | 'banned';
  roles: RoleName[];
}

export interface HealthStatus {
  status: string;
  check: string;
  service: string;
  environment: string;
}

export interface ApiSuccessEnvelope<T> {
  success: true;
  data: T;
  meta: {
    timestamp: string;
    correlationId?: string;
  };
}

export interface ApiErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details: unknown[];
  };
  meta: {
    timestamp: string;
    path: string;
    correlationId?: string;
  };
}

export function getVisibleNavItems(roles: readonly RoleName[]): AdminNavItem[] {
  const adminRoles = roles.filter((r): r is AdminRole => r !== 'player');
  return ADMIN_NAV_ITEMS.filter((item) =>
    item.allowedRoles.some((allowed) => adminRoles.includes(allowed)),
  );
}

export function hasAnyAdminRole(roles: readonly RoleName[]): boolean {
  return roles.some((role) => role !== 'player');
}
