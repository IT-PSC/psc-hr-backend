import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUrl, Matches, MaxLength, Min, ValidateNested } from 'class-validator';

const slotKinds = ['company', 'branch', 'department', 'position'] as const;
const slotId = /^[a-zA-Z0-9-]{1,100}$/;

export class ChartDraftSlotDto {
  @Matches(slotId)
  id!: string;

  @Matches(/^(?:[a-zA-Z0-9-]{1,100})?$/)
  parentId!: string;

  @IsIn(slotKinds)
  kind!: (typeof slotKinds)[number];

  @IsString()
  @MaxLength(160)
  title!: string;

  @IsString()
  @MaxLength(160)
  employeeName!: string;

  @IsString()
  @MaxLength(1000)
  notes!: string;

  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  imageUrl?: string;
}

export class SaveChartDraftDto {
  @IsString()
  @MaxLength(120)
  @Matches(/\S/, { message: 'Enter a draft name' })
  name!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(150)
  @ValidateNested({ each: true })
  @Type(() => ChartDraftSlotDto)
  slots!: ChartDraftSlotDto[];
}

export class UpdateChartDraftDto extends SaveChartDraftDto {
  @IsInt()
  @Min(1)
  revision!: number;
}
