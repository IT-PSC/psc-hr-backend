import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../../common/roles/types';
import { UpdateKpiDto } from './dto/kpi.dto';
import { KpiService } from './kpi.service';

@ApiTags('Performance')
@ApiBearerAuth()
@Controller('performance/kpi')
export class KpiController {
  constructor(private readonly kpi: KpiService) {}

  @Get(':month')
  @RequirePermission('performance', 'view')
  list(@Param('month') month: string, @CurrentUser() user: JwtPayload) {
    return this.kpi.list(month, user);
  }

  @Get(':month/:employeeId')
  @RequirePermission('performance', 'view')
  detail(@Param('month') month: string, @Param('employeeId') employeeId: string, @CurrentUser() user: JwtPayload) {
    return this.kpi.detail(month, employeeId, user);
  }

  @Patch(':month/:employeeId')
  @RequirePermission('performance', 'view')
  update(@Param('month') month: string, @Param('employeeId') employeeId: string, @CurrentUser() user: JwtPayload, @Body() dto: UpdateKpiDto) {
    return this.kpi.update(month, employeeId, user, dto);
  }
}
