import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class PatchAttendanceNetworkDto {
  @ApiProperty({ type: [String], description: 'Approved office IPv4 or IPv6 addresses and CIDR ranges' })
  @IsArray()
  @ArrayMaxSize(32)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  officeIpAllowlist!: string[];
}

export class PatchPlatformSettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  companyName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  companyNameKm?: string;

  @ApiPropertyOptional({ example: '08:00' })
  @IsOptional()
  @IsString()
  workStart?: string;

  @ApiPropertyOptional({ example: '17:00' })
  @IsOptional()
  @IsString()
  workEnd?: string;

  @ApiPropertyOptional({ example: 'Asia/Phnom_Penh' })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  checkInAllowButton?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  checkInAllowQr?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  checkInAllowLocation?: boolean;

  @ApiPropertyOptional({ example: 'allow_with_reason' })
  @IsOptional()
  @IsString()
  outsidePolicy?: string;

  @ApiPropertyOptional({ example: 'flag' })
  @IsOptional()
  @IsString()
  locationRequired?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(24 * 60)
  idleTimeoutMinutesDefault?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(24 * 60)
  idleTimeoutMinutesPrivileged?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  twoStepRoles?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  maskPhoneByDefault?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  payroll?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  welcomeTemplate?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'Company Telegram chat id. Empty/null falls back to TELEGRAM_DEFAULT_CHAT_ID.',
    example: '1841150705',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  telegramChatId?: string | null;

  @ApiPropertyOptional({ example: '07:30', nullable: true })
  @IsOptional()
  @IsString()
  punchCheckInAlertAt?: string | null;

  @ApiPropertyOptional({ example: '17:30', nullable: true })
  @IsOptional()
  @IsString()
  punchCheckOutAlertAt?: string | null;

  @ApiPropertyOptional({ example: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(12 * 60)
  punchCheckInOffsetMin?: number;

  @ApiPropertyOptional({ example: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(12 * 60)
  punchCheckOutOffsetMin?: number;
}

export class CreateOfficeLocationDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nameKm?: string;

  @ApiProperty({ example: 11.5564 })
  @IsNumber()
  latitude!: number;

  @ApiProperty({ example: 104.9282 })
  @IsNumber()
  longitude!: number;

  @ApiPropertyOptional({ default: 200 })
  @IsOptional()
  @IsInt()
  @Min(1)
  radiusMetres?: number;
}

export class UpdateOfficeLocationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nameKm?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  latitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  longitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  radiusMetres?: number;
}

export class ApprovalStepDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  order!: number;

  @ApiProperty({ example: 'manager' })
  @IsString()
  @MinLength(1)
  role!: string;

  @ApiPropertyOptional({ example: 'any' })
  @IsOptional()
  @IsString()
  mode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  condition?: string;
}

export class UpsertApprovalChainDto {
  @ApiProperty({ example: 'leave' })
  @IsString()
  @MinLength(1)
  requestType!: string;

  @ApiProperty({ type: [ApprovalStepDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ApprovalStepDto)
  steps!: ApprovalStepDto[];
}

export class CreateLetterTemplateDto {
  @ApiProperty({ example: 'employment_certificate' })
  @IsString()
  @MinLength(1)
  kind!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  bodyEn!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bodyKm?: string;

  @ApiPropertyOptional({ default: 'both' })
  @IsOptional()
  @IsString()
  defaultLang?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  useKhmerNumerals?: boolean;
}

export class UpdateLetterTemplateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  kind?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  bodyEn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bodyKm?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultLang?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  useKhmerNumerals?: boolean;
}

export class PatchWelcomeTemplateDto {
  @ApiProperty({ description: 'Stored on PlatformSettings.welcomeTemplate' })
  @IsObject()
  welcomeTemplate!: Record<string, unknown>;
}
