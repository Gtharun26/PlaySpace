import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedUser, RoleName } from '../auth.types';

export const IS_PUBLIC_KEY = 'playspace:isPublic';
export const SKIP_ACCOUNT_STATUS_KEY = 'playspace:skipAccountStatus';
export const ALLOW_DURING_REVOCATION_KEY = 'playspace:allowDuringRevocation';
export const REQUIRED_ROLES_KEY = 'playspace:requiredRoles';
export const REQUIRE_AAL2_KEY = 'playspace:requireAal2';
export const REQUIRE_FRESH_AUTH_KEY = 'playspace:requireFreshAuth';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * Used exclusively by POST /api/v1/auth/sync so brand-new confirmed Supabase users
 * without an existing public.users row can complete bootstrap profile creation.
 */
export const SkipAccountStatus = () =>
  SetMetadata(SKIP_ACCOUNT_STATUS_KEY, true);

/**
 * Used exclusively by POST /api/v1/auth/logout-all so an in-progress global
 * revocation can be safely continued/retried by the user's unexpired JWT
 * (still rejecting suspended/banned/deleted accounts and iat <= tokens_valid_after_epoch).
 */
export const AllowDuringRevocation = () =>
  SetMetadata(ALLOW_DURING_REVOCATION_KEY, true);

export const Roles = (...roles: RoleName[]) =>
  SetMetadata(REQUIRED_ROLES_KEY, roles);

export const RequireAal2 = () => SetMetadata(REQUIRE_AAL2_KEY, true);

export const RequireFreshAuth = () => SetMetadata(REQUIRE_FRESH_AUTH_KEY, true);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const request = ctx
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    return request.user!;
  },
);
