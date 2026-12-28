import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../../common/roles/types';
import { HrMonthlyQueryDto, HrTrendsQueryDto, TeamActivityQueryDto } from './dto/reports.dto';
import { ReportsService } from './reports.service';

@ApiTags('Reports & Compliance')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('hr-summary')
  @RequirePermission('reports', 'view')
  @ApiOperation({ summary: 'Headcount, leave, attendance, and contract summary' })
  hrSummary(@CurrentUser() user: JwtPayload) {
    return this.reports.hrSummary(user);
  }

  @Get('team-activity')
  @RequirePermission('reports', 'view')
  @ApiOperation({ summary: 'Scoped attendance, leave, and overtime totals for a date range' })
  teamActivity(@Query() query: TeamActivityQueryDto, @CurrentUser() user: JwtPayload) {
    return this.reports.teamActivity(query, user);
  }

  @Get('hr-monthly')
  @RequirePermission('reports', 'view')
  @ApiOperation({
    summary: 'Headcount, attendance rate, leave days, hires, and exits for one month',
  })
  hrMonthly(
    @Query() query: HrMonthlyQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.reports.hrMonthly(query, user);
  }

  @Get('hr-trends')
  @RequirePermission('reports', 'view')
  @ApiOperation({ summary: 'Monthly HR snapshots for the last N months' })
  hrTrends(@Query() query: HrTrendsQueryDto, @CurrentUser() user: JwtPayload) {
    return this.reports.hrTrends(query, user);
  }

  @Get('finance-summary')
  @RequirePermission('finance_reports', 'view')
  @ApiOperation({ summary: 'Finance summary plus journals, AR, tax, and cash ops' })
  financeSummary() {
    return this.reports.financeSummary();
  }
}
