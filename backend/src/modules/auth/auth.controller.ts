import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  AllowDuringRevocation,
  CurrentUser,
  SkipAccountStatus,
} from './decorators/auth.decorators';
import type { AuthenticatedUser } from './auth.types';
import { AuthService } from './auth.service';
import { LogoutDto, SyncAuthDto } from './dto/auth.dto';

@ApiTags('auth')
@ApiBearerAuth()
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('sync')
  @HttpCode(200)
  @SkipAccountStatus()
  @ApiOperation({
    summary: 'Verify email confirmation and idempotently sync user profile',
  })
  async sync(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SyncAuthDto,
    @Req() req: Request,
  ) {
    const headerSessionId = req.header('x-client-session-id')?.trim();
    return this.authService.syncProfile(
      user,
      dto,
      headerSessionId && headerSessionId.length > 0
        ? headerSessionId
        : undefined,
    );
  }

  @Post('logout')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Disconnect and revoke only the current authenticated session',
  })
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: LogoutDto,
  ) {
    return this.authService.logoutCurrentSession(user, {
      clientSessionId: dto.clientSessionId ?? user.clientSessionId,
    });
  }

  @Post('logout-all')
  @AllowDuringRevocation()
  @ApiOperation({
    summary:
      'Execute or continue durable 4-stage global session revocation across all devices',
  })
  async logoutAll(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.logoutAllSessions(user);
    res.status(result.authRevocationStatus === 'completed' ? 200 : 202);
    return result;
  }
}
