import { Module } from '@nestjs/common';
import {
  AuthRevocationService,
  SOCKET_SESSION_EVICTOR,
} from './auth-revocation.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AccountStatusGuard } from './guards/account-status.guard';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import {
  JWT_KEY_RESOLVER,
  JwtVerificationService,
} from './jwt-verification.service';
import { SessionRegistryService } from './session-registry.service';
import {
  SUPABASE_AUTH_GATEWAY,
  SupabaseAdminService,
} from './supabase-admin.service';

@Module({
  controllers: [AuthController],
  providers: [
    { provide: JWT_KEY_RESOLVER, useValue: undefined },
    { provide: SUPABASE_AUTH_GATEWAY, useValue: undefined },
    SessionRegistryService,
    { provide: SOCKET_SESSION_EVICTOR, useExisting: SessionRegistryService },
    JwtVerificationService,
    SupabaseAdminService,
    AuthRevocationService,
    AuthService,
    JwtAuthGuard,
    AccountStatusGuard,
    RolesGuard,
  ],
  exports: [
    SessionRegistryService,
    SOCKET_SESSION_EVICTOR,
    JwtVerificationService,
    SupabaseAdminService,
    AuthRevocationService,
    JwtAuthGuard,
    AccountStatusGuard,
    RolesGuard,
  ],
})
export class AuthModule {}
