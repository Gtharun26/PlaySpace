export type RoleName =
  | 'player'
  | 'moderator'
  | 'user_admin'
  | 'game_admin'
  | 'technical_admin'
  | 'analyst'
  | 'super_admin';

export const ADMIN_ROLES: readonly RoleName[] = [
  'moderator',
  'user_admin',
  'game_admin',
  'technical_admin',
  'analyst',
  'super_admin',
] as const;

export type AssuranceLevel = 'aal1' | 'aal2';

export interface AuthenticatedUser {
  userId: string;
  email?: string;
  aal: AssuranceLevel;
  sessionId?: string;
  clientSessionId?: string;
  iat: number;
  rawToken: string;
  roles: RoleName[];
  accountStatus?: 'active' | 'suspended' | 'banned';
  hasRecentAuthClaim: boolean;
}

export interface CanonicalUserAuthRow {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  status: 'active' | 'suspended' | 'banned';
  suspended_until: string | null;
  deleted_at: string | null;
  revocation_in_progress: boolean;
  revocation_operation_id: string | null;
  revocation_stage:
    | 'pending_ws'
    | 'pending_supabase'
    | 'supabase_revoked'
    | 'completed'
    | null;
  tokens_valid_after_epoch: number | null;
  livekit_eviction_status: string;
}
