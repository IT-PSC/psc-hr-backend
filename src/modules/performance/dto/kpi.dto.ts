import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class UpdateKpiDto {
  @IsIn(['save', 'publish', 'reopen'])
  action!: 'save' | 'publish' | 'reopen';

  @IsInt()
  @Min(0)
  revision!: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  dress?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  misconduct?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  teamwork?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;
}
