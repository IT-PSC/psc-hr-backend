import { Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../../common/roles/types';
import { PayrollBatchesService } from './payroll-batches.service';

@ApiTags('Payroll')
@ApiBearerAuth()
@Controller('payroll-batches')
export class PayrollBatchesController {
  constructor(private readonly batches: PayrollBatchesService) {}

  @Get('months')
  @RequirePermission('payroll', 'view', 'company')
  months() {
    return this.batches.months();
  }

  @Get(':month/preview')
  @RequirePermission('payroll', 'view', 'company')
  preview(@Param('month') month: string) {
    return this.batches.preview(month);
  }

  @Post(':month/draft')
  @RequirePermission('payroll', 'create', 'company')
  createDraft(@Param('month') month: string, @CurrentUser() user: JwtPayload) {
    return this.batches.createDraft(month, user.employeeId ?? user.sub);
  }
}
