import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class ApLineDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  description!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  category?: string;

  @ApiProperty({ example: 100 })
  @IsNumber()
  @Min(0)
  amount!: number;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  invoiceRef?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  invoiceDate?: string;
}

export class CreateApDocumentDto {
  @ApiProperty({ example: 'AP-2026-001' })
  @IsString()
  @MinLength(1)
  docNumber!: string;

  @ApiPropertyOptional({ enum: ['PR', 'ER', 'DI-PR'], default: 'PR' })
  @IsOptional()
  @IsIn(['PR', 'ER', 'DI-PR'])
  docType?: string;

  @ApiProperty({ example: 'ABC Supplies' })
  @IsString()
  @MinLength(1)
  supplier!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  purpose?: string;

  @ApiPropertyOptional({
    description: 'Header amount; if omitted, sum of lines is used',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  amount?: number;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ type: [ApLineDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ApLineDto)
  lines?: ApLineDto[];
}

export class DecisionNoteDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;
}

export class ApPaymentAllocationDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  documentId!: string;

  @ApiProperty({ example: 'USD' })
  @IsString()
  @IsIn(['USD', 'KHR'])
  currency!: string;

  @ApiProperty({ example: 40 })
  @IsNumber()
  @Min(0.01)
  amount!: number;
}

export class RecordApPaymentDto {
  @ApiProperty({ example: '2026-12-02' })
  @IsString()
  @MinLength(1)
  paidAt!: string;

  @ApiProperty({ enum: ['bank_transfer', 'cash'] })
  @IsIn(['bank_transfer', 'cash'])
  method!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  fundId!: string;

  @ApiProperty({ example: 'USD' })
  @IsString()
  @IsIn(['USD', 'KHR'])
  sourceCurrency!: string;

  @ApiProperty({ example: 40 })
  @IsNumber()
  @Min(0.01)
  sourceAmount!: number;

  @ApiPropertyOptional({ example: 4100 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  fxRateUsed?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  transactionRef?: string;

  @ApiProperty({ type: [ApPaymentAllocationDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ApPaymentAllocationDto)
  allocations!: ApPaymentAllocationDto[];

  @ApiProperty({
    description: 'Idempotency key — duplicate active ops are rejected',
  })
  @IsString()
  @MinLength(1)
  operationId!: string;
}

export class ReverseApPaymentDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  reason!: string;
}
