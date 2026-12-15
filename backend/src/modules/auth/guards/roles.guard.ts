import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { DatabaseService } from '../../../database/database.service';
import type { AuthenticatedUser, RoleName } from '../auth.types';
import {
  IS_PUBLIC_KEY,
  REQUIRE_AAL2_KEY,
  REQUIRE_FRESH_AUTH_KEY,
  REQUIRED_ROLES_KEY,
  SKIP_ACCOUNT_STATUS_KEY,
} from '../decorators/auth.decorators';

/**
 * Third guard in the pipeline: loads authoritative DB roles (`user_roles`)
 * and enforces `@Roles`, `@RequireAal2`, and `@RequireFreshAuth`.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: DatabaseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const skipStatus = this.reflector.getAllAndOverride<boolean>(
      SKIP_ACCOUNT_STATUS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (skipStatus) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Authenticated user context missing.',
      });
    }

    const rolesResult = await this.db.queryFailClosed<{ name: RoleName }>(
      `SELECT r.name
       FROM public.user_roles ur
       JOIN public.roles r ON r.id = ur.role_id
       WHERE ur.user_id = $1`,
      [user.userId],
    );

    const assignedRoles = rolesResult.rows.map((r) => r.name);
    user.roles = assignedRoles;

    const requiredRoles = this.reflector.getAllAndOverride<
      RoleName[] | undefined
    >(REQUIRED_ROLES_KEY, [context.getHandler(), context.getClass()]);

    if (requiredRoles && requiredRoles.length > 0) {
      const hasRequiredRole = requiredRoles.some((role) =>
        assignedRoles.includes(role),
      );
      if (!hasRequiredRole) {
        throw new ForbiddenException({
          code: 'FORBIDDEN_ACTION',
          message: 'Insufficient role permissions for this operation.',
        });
      }
    }

    const requireAal2 = this.reflector.getAllAndOverride<boolean>(
      REQUIRE_AAL2_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (requireAal2 && user.aal !== 'aal2') {
      throw new ForbiddenException({
        code: 'MFA_REQUIRED',
        message: 'Multi-factor authentication (aal2) is required.',
      });
    }

    const requireFreshAuth = this.reflector.getAllAndOverride<boolean>(
      REQUIRE_FRESH_AUTH_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (requireFreshAuth && !user.hasRecentAuthClaim) {
      throw new ForbiddenException({
        code: 'FRESH_AUTH_REQUIRED',
        message: 'Recent authentication step-up verification is required.',
      });
    }

    return true;
  }
}
