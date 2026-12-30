import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../../common/roles/types';
import {
  CreatePayrollRunDto,
  DecisionNoteDto,
  ReplacePayrollLinesDto,
} from './dto/payroll.dto';
import { PayrollPscService } from './payroll-psc.service';

@ApiTags('Payroll')
@ApiBearerAuth()
@Controller('payroll-psc')
export class PayrollPscController {
  constructor(private readonly payroll: PayrollPscService) {}

  @Get('runs')
  @RequirePermission('payroll', 'view')
  @ApiOperation({ summary: 'List PSC payroll runs (optional ?status=)' })
  runs(@Query('status') status?: string) {
    return this.payroll.runs(status);
  }

  @Get('runs/:id')
  @RequirePermission('payroll', 'view')
  @ApiOperation({ summary: 'Get payroll run with lines' })
  getOne(@Param('id') id: string) {
    return this.payroll.getRun(id);
  }

  @Post('runs')
  @RequirePermission('payroll', 'create')
  @ApiOperation({ summary: 'Create draft payroll run (optional lines)' })
  @ApiResponse({ status: 201 })
  create(@Body() dto: CreatePayrollRunDto, @CurrentUser() user: JwtPayload) {
    return this.payroll.createDraft(dto, user.employeeId ?? user.sub);
  }

  @Put('runs/:id/lines')
  @RequirePermission('payroll', 'create')
  @ApiOperation({ summary: 'Replace payroll lines (draft/returned only)' })
  replaceLines(
    @Param('id') id: string,
    @Body() dto: ReplacePayrollLinesDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.payroll.replaceLines(id, dto.lines, user.employeeId ?? user.sub);
  }

  @Post('runs/:id/submit')
  @RequirePermission('payroll', 'create')
  @ApiOperation({ summary: 'Submit draft → awaiting_md_approval' })
  submit(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.payroll.submit(id, user.employeeId ?? user.sub);
  }

  @Post('runs/:id/return')
  @RequirePermission('payroll', 'approve')
  @ApiOperation({ summary: 'Return awaiting run for edits' })
  returnRun(
    @Param('id') id: string,
    @Body() dto: DecisionNoteDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.payroll.returnRun(id, dto.note, user.employeeId ?? user.sub);
  }

  @Post('runs/:id/approve-md')
  @RequirePermission('payroll', 'approve')
  @ApiOperation({
    summary:
      'MD-approve → emit payroll.psc.approved → Finance draft posting',
  })
  approveMd(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.payroll.approveMd(id, user.employeeId ?? user.sub);
  }

  @Post('runs/:id/prepare')
  @RequirePermission('payroll', 'edit')
  @ApiOperation({ summary: 'Finance prepares an MD-approved payroll batch' })
  prepare(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.payroll.preparePayment(id, user.employeeId ?? user.sub, user.roles ?? []);
  }

  @Post('runs/:id/verify')
  @RequirePermission('payroll', 'edit')
  @ApiOperation({ summary: 'Second officer verifies a prepared payroll batch' })
  verify(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.payroll.verifyPayment(id, user.employeeId ?? user.sub, user.roles ?? []);
  }

  @Post('runs/:id/bank-file')
  @RequirePermission('payroll', 'export')
  @ApiOperation({ summary: 'Record that a bank batch file was generated' })
  bankFile(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.payroll.recordBankFile(id, user.employeeId ?? user.sub, user.roles ?? []);
  }

  @Post('runs/:id/mark-paid')
  @RequirePermission('payroll', 'edit')
  @ApiOperation({ summary: 'Mark md_approved run as paid' })
  markPaid(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.payroll.markPaid(id, user.employeeId ?? user.sub, user.roles ?? []);
  }
}
