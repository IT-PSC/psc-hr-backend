import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

export class CreateNotificationDto {
  @ApiProperty({ description: 'Recipient User.id' })
  @IsString()
  @MinLength(1)
  userId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  titleKm?: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  message!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  messageKm?: string;

  @ApiPropertyOptional({
    enum: ['info', 'success', 'warning', 'leave', 'payroll', 'system'],
  })
  @IsOptional()
  @IsString()
  type?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  link?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  approvalRequestId?: string;
}

export class NotificationListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  unreadOnly?: string;
}

export class UpdateNotificationSettingsDto {
  @ApiPropertyOptional({ description: 'SPA NotificationSettings object' })
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'Ignored. Telegram chat id is assigned by HR Admin / System Admin or TELEGRAM_DEFAULT_CHAT_ID.',
    example: '1841150705',
  })
  @IsOptional()
  @IsString()
  telegramChatId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  telegramEnabled?: boolean;
}
