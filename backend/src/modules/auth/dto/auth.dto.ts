import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class SyncAuthDto {
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(32)
  @Matches(/^[a-zA-Z0-9_]+$/, {
    message: 'username may contain only letters, numbers, and underscores',
  })
  username?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  displayName?: string;

  @IsOptional()
  @IsString()
  @MinLength(16)
  @MaxLength(128)
  @Matches(/^[a-zA-Z0-9._-]+$/, {
    message: 'clientSessionId contains invalid characters',
  })
  clientSessionId?: string;
}

export class LogoutDto {
  @IsOptional()
  @IsString()
  @MinLength(16)
  @MaxLength(128)
  @Matches(/^[a-zA-Z0-9._-]+$/, {
    message: 'clientSessionId contains invalid characters',
  })
  clientSessionId?: string;
}
