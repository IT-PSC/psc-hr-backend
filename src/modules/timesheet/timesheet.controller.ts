import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/roles.decorator';
import { todayYmdPhnomPenh } from '../../common/time/phnom-penh';
import type { JwtPayload } from '../../common/roles/types';
import { TimesheetService } from './timesheet.service';

@ApiTags('Timesheet')
@ApiBearerAuth()
@Controller('timesheets')
export class TimesheetController {
  constructor(private readonly timesheets: TimesheetService) {}

  @Get()
  @RequirePermission('timesheet', 'view')
  @ApiOperation({ summary: 'Month timesheet summary from attendance' })
  summary(
    @CurrentUser() user: JwtPayload,
    @Query('month') month: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.timesheets.summary(user, month || todayYmdPhnomPenh().slice(0, 7), employeeId);
  }

  @Post(':month/submit')
  @RequirePermission('timesheet', 'create')
  @ApiOperation({ summary: 'Submit your own monthly timesheet' })
  submit(@Param('month') month: string, @CurrentUser() user: JwtPayload) {
    return this.timesheets.submit(user, month);
  }

  @Post(':month/submit-company')
  @RequirePermission('timesheet', 'edit', 'company')
  @ApiOperation({ summary: 'Submit company month for approval' })
  submitCompany(@Param('month') month: string, @CurrentUser() user: JwtPayload) {
    return this.timesheets.submit(user, month, true);
  }

  @Post(':month/lock')
  @RequirePermission('timesheet', 'edit')
  @ApiOperation({ summary: 'Lock timesheet month' })
  lock(@Param('month') month: string, @CurrentUser() user: JwtPayload) {
    return this.timesheets.lock(user, month);
  }
}
