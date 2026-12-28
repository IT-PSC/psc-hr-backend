import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

export class StartOnboardingDto {
  @ApiProperty()
  @IsString()
  employeeId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  templateId?: string;

  @ApiProperty({ example: '2026-12-01' })
  @IsString()
  joiningDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  managerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  departmentId?: string;
}

export class UpdateOnboardingCaseDto {
  @ApiPropertyOptional({
    enum: [
      'preboarding',
      'first_day',
      'first_week',
      'day30',
      'day60',
      'day90',
      'completed',
    ],
  })
  @IsOptional()
  @IsString()
  stage?: string;

  @ApiPropertyOptional({
    enum: ['not_started', 'in_progress', 'completed', 'overdue'],
  })
  @IsOptional()
  @IsString()
  status?: string;
}

export class UpdateOnboardingTaskDto {
  @ApiPropertyOptional({
    enum: ['pending', 'in_progress', 'completed', 'overdue', 'skipped'],
  })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assigneeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dueDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  priority?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  weight?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  required?: boolean;
}

export class CreateOnboardingTaskDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  title!: string;

  @ApiPropertyOptional({ default: 'hr' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assigneeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dueDate?: string;

  @ApiPropertyOptional({ default: 'medium' })
  @IsOptional()
  @IsString()
  priority?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  weight?: number;
}

export class CreateOnboardingTrainingDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ example: '2026-12-10T09:00:00' })
  @IsString()
  scheduledAt!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  location?: string;

  @ApiPropertyOptional({ enum: ['scheduled', 'attended', 'missed'] })
  @IsOptional()
  @IsString()
  attendance?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  facilitatorId?: string;
}

export class UpdateOnboardingTrainingDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  scheduledAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  location?: string | null;

  @ApiPropertyOptional({ enum: ['scheduled', 'attended', 'missed'] })
  @IsOptional()
  @IsString()
  attendance?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  facilitatorId?: string | null;
}

export class UpsertTemplateDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nameKm?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiProperty({
    type: 'array',
    description: 'Task definitions [{title, category, priority, required, weight}]',
  })
  @IsArray()
  taskDefs!: Array<Record<string, unknown>>;
}
