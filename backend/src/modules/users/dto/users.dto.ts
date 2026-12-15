import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class UpdateProfileDto {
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
}

export class UpdatePreferencesDto {
  @IsOptional()
  @IsBoolean()
  notifyFriendRequests?: boolean;

  @IsOptional()
  @IsBoolean()
  notifyRoomInvites?: boolean;

  @IsOptional()
  @IsBoolean()
  notifyDirectMessages?: boolean;

  @IsOptional()
  @IsIn(['everyone', 'friends', 'none'])
  privacyAllowDmFrom?: 'everyone' | 'friends' | 'none';

  @IsOptional()
  @IsBoolean()
  audioInputMutedDefault?: boolean;

  @IsOptional()
  @IsIn(['system', 'light', 'dark'])
  uiTheme?: 'system' | 'light' | 'dark';
}
