import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma, type Employee, type PayrollConfigSettings } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { PrismaService } from '../../common/prisma/prisma.service';
import { todayYmdPhnomPenh } from '../../common/time/phnom-penh';
import { TimesheetService, type TimesheetSnapshot } from '../timesheet/timesheet.service';

type Issue = 'missing_approval' | 'changed_timesheet' | 'existing_payslip' | 'missing_salary' | 'unpaid_leave_conflict' | 'negative_net';
const DAY_MS = 86_400_000;

function calendarDate(value: Date) {
  return value.toISOString().slice(0, 10);
}

function roundMoney(value: Prisma.Decimal) {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function yearsAsOf(start: Date | null, date: Date) {
  if (!start) return 0;
  const years = date.getUTCFullYear() - start.getUTCFullYear();
  const anniversaryReached = calendarDate(date).slice(5) >= calendarDate(start).slice(5);
  return Math.max(0, years - (anniversaryReached ? 0 : 1));
}

function readSnapshot(value: Prisma.JsonValue): TimesheetSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (!Array.isArray(value.attendance) || !Array.isArray(value.overtime)) return null;
  return value as unknown as TimesheetSnapshot;
}

@Injectable()
export class PayrollBatchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly timesheets: TimesheetService,
  ) {}

  async months() {
    const [locks, batches] = await Promise.all([
      this.prisma.timesheetLock.findMany({ select: { month: true } }),
      this.prisma.payrollBatch.findMany({ select: { month: true } }),
    ]);
    return [...new Set([...locks, ...batches].map(({ month }) => month))].sort().reverse();
  }

  private calculate(
    employee: Pick<Employee, 'baseSalary' | 'allowances' | 'deductions' | 'startDate'>,
    settings: PayrollConfigSettings,
    month: string,
    overtimeHours: number,
    unpaidDays: number,
  ) {
    const base = employee.baseSalary ?? new Prisma.Decimal(0);
    const allowances = employee.allowances ?? new Prisma.Decimal(0);
    const dailyRate = base.div(settings.workingDaysPerMonth);
    const unpaidDeduction = roundMoney(Prisma.Decimal.min(base, dailyRate.mul(unpaidDays)));
    const overtime = roundMoney(dailyRate.div(8).mul(overtimeHours).mul(settings.otMultiplier));
    const seniority = roundMoney(settings.seniorityPerYear.mul(
      Math.min(settings.seniorityMaxYears, yearsAsOf(employee.startDate, new Date(month + '-15'))),
    ));
    const gross = roundMoney(base.plus(allowances).plus(overtime).plus(seniority));
    const tax = roundMoney(Prisma.Decimal.max(0, gross.minus(unpaidDeduction)).mul(settings.taxOnSalaryRate));
    const nssfEmployee = roundMoney(base.mul(settings.nssfEmployeeRate));
    const nssfEmployer = roundMoney(base.mul(settings.nssfEmployerRate));
    const deductions = roundMoney((employee.deductions ?? new Prisma.Decimal(0)).plus(unpaidDeduction));
    const netPay = roundMoney(gross.minus(deductions).minus(tax).minus(nssfEmployee));
    return {
      baseSalary: Number(base),
      allowances: Number(allowances),
      seniority: Number(seniority),
      overtime: Number(overtime),
      gross: Number(gross),
      unpaidDeduction: Number(unpaidDeduction),
      deductions: Number(deductions),
      tax: Number(tax),
      nssfEmployee: Number(nssfEmployee),
      nssfEmployer: Number(nssfEmployer),
      netPay: Number(netPay),
    };
  }

  private async readPreview(db: Prisma.TransactionClient, month: string) {
    const date = this.timesheets.monthRange(month);
    const start = new Date(date.gte);
    const end = new Date(date.lte);
    const [lock, stored, settings, employees, holidays] = await Promise.all([
      db.timesheetLock.findUnique({ where: { month } }),
      db.payrollBatch.findUnique({
        where: { month },
        include: { payslips: { select: { id: true, calculationSnapshot: true } } },
      }),
      db.payrollConfigSettings.findUnique({ where: { id: 'default' } }),
      db.employee.findMany({
        where: {
          AND: [
            { OR: [{ startDate: null }, { startDate: { lte: end } }] },
            { OR: [{ lastWorkingDay: null }, { lastWorkingDay: { gte: start } }] },
            { OR: [
              { status: { in: ['active', 'probation', 'on_leave'] } },
              { lastWorkingDay: { gte: start, lte: end } },
            ] },
          ],
        },
        select: { id: true, firstName: true, lastName: true, baseSalary: true, allowances: true, deductions: true, startDate: true },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      }),
      db.publicHoliday.findMany({ where: { date }, select: { date: true } }),
    ]);
    const ids = employees.map(({ id }) => id);
    const [submissions, current, leave, payslips] = await Promise.all([
      db.timesheetApproval.findMany({
        where: { month, scopeKey: { in: ids.map((id) => 'employee:' + id) }, status: 'approved' },
        select: { id: true, scopeKey: true, approvalId: true, snapshot: true },
      }),
      this.timesheets.readSnapshots(db, month, ids),
      db.leaveRequest.findMany({
        where: {
          employeeId: { in: ids }, status: 'approved',
          startDate: { lte: end }, endDate: { gte: start }, leaveType: { paid: false },
        },
        select: { id: true, startDate: true, endDate: true, employeeId: true, halfDay: true },
        orderBy: { id: 'asc' },
      }),
      db.payslip.findMany({ where: { month, employeeId: { in: ids } }, select: { employeeId: true, payrollBatchId: true } }),
    ]);
    const byScope = new Map(submissions.map((row) => [row.scopeKey, row]));
    const slips = new Map(payslips.map((row) => [row.employeeId, row]));
    const holidayDates = new Set(holidays.map((row) => row.date));
    const leaveByEmployee = new Map<string, typeof leave>();
    for (const request of leave) {
      const requests = leaveByEmployee.get(request.employeeId) ?? [];
      requests.push(request);
      leaveByEmployee.set(request.employeeId, requests);
    }
    const rows = employees.map((employee) => {
      const submission = byScope.get('employee:' + employee.id);
      const snapshot = readSnapshot(submission?.snapshot ?? null);
      const metrics = snapshot ? this.timesheets.summarizeSnapshot(snapshot) : null;
      const issues: Issue[] = [];
      if (!snapshot) issues.push('missing_approval');
      else if (!isDeepStrictEqual(snapshot, current.get(employee.id))) issues.push('changed_timesheet');
      if (slips.has(employee.id) && (!stored || slips.get(employee.id)?.payrollBatchId !== stored.id)) issues.push('existing_payslip');
      if (employee.baseSalary == null || employee.baseSalary.lt(0)) issues.push('missing_salary');

      // Leave follows the attendance calendar: weekdays other than public holidays.
      const unpaidSources = (leaveByEmployee.get(employee.id) ?? []).flatMap((request) => {
        let days = 0;
        const startAt = Math.max(request.startDate.getTime(), start.getTime());
        const endAt = Math.min(request.endDate.getTime(), end.getTime());
        for (let timestamp = startAt; timestamp <= endAt; timestamp += DAY_MS) {
          const day = new Date(timestamp);
          const weekday = day.getUTCDay();
          const dayKey = calendarDate(day);
          if (weekday === 0 || weekday === 6 || holidayDates.has(dayKey)) continue;
          if (!request.halfDay && snapshot?.attendance.some((entry) => entry.date === dayKey && entry.checkIn && entry.checkOut)) {
            if (!issues.includes('unpaid_leave_conflict')) issues.push('unpaid_leave_conflict');
          }
          days += request.halfDay ? 0.5 : 1;
        }
        return days ? [{ id: request.id, days }] : [];
      });
      const unpaidLeaveDays = unpaidSources.reduce((total, request) => total + request.days, 0);
      const amounts = settings && settings.workingDaysPerMonth > 0 && metrics && employee.baseSalary != null
        ? this.calculate(employee, settings, month, metrics.otHours, unpaidLeaveDays)
        : null;
      if (amounts && amounts.netPay < 0) issues.push('negative_net');

      return {
        employeeId: employee.id,
        employeeName: `${employee.firstName} ${employee.lastName}`,
        timesheetId: submission?.id ?? null,
        approvalId: submission?.approvalId ?? null,
        workedHours: metrics?.worked ?? null,
        workedDays: metrics?.workedDays ?? null,
        approvedOvertimeHours: metrics?.otHours ?? null,
        unpaidLeaveDays,
        unpaidSources,
        settings: settings ? {
          workingDaysPerMonth: settings.workingDaysPerMonth,
          overtimeMultiplier: Number(settings.otMultiplier),
          salaryTaxRate: Number(settings.taxOnSalaryRate),
          employeeNssfRate: Number(settings.nssfEmployeeRate),
          employerNssfRate: Number(settings.nssfEmployerRate),
          seniorityPerYear: Number(settings.seniorityPerYear),
          seniorityMaxYears: settings.seniorityMaxYears,
        } : null,
        issues,
        amounts,
      };
    });
    const settingsReady = Boolean(settings && settings.workingDaysPerMonth > 0);
    // Changes after approval are visible, but the approved hours remain the source of pay.
    const eligible = rows.length > 0 && rows.every((row) => row.issues.every((issue) => issue === 'changed_timesheet'));
    return {
      month,
      locked: Boolean(lock),
      settingsReady,
      settingsNote: settings?.sampleDisclaimer ?? null,
      canCreate: !stored && Boolean(lock) && settingsReady && eligible && month <= todayYmdPhnomPenh().slice(0, 7),
      rows,
      batch: stored ? {
        id: stored.id,
        status: stored.status,
        createdAt: stored.createdAt,
        lines: stored.payslips.map(({ id, calculationSnapshot }) => ({ payslipId: id, source: calculationSnapshot })),
      } : null,
    };
  }

  preview(month: string) {
    return this.prisma.$transaction((tx) => this.readPreview(tx, month), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }

  async createDraft(month: string, actorId: string) {
    this.timesheets.monthRange(month);
    try {
      await this.prisma.$transaction(async (tx) => {
        // The unique month is the idempotency key. Existing drafts keep their original inputs.
        if (await tx.payrollBatch.findUnique({ where: { month } })) return;
        const preview = await this.readPreview(tx, month);
        if (!preview.locked) throw new ConflictException('Lock the timesheet month before preparing payroll');
        if (!preview.settingsReady) throw new BadRequestException('Complete the payroll calculation settings before creating a draft');
        if (!preview.canCreate) throw new ConflictException('Resolve the payroll preview issues before creating a draft');

        const batch = await tx.payrollBatch.create({ data: { month, createdBy: actorId } });
        await tx.payslip.createMany({
          data: preview.rows.map((row) => {
            const amounts = row.amounts!;
            return {
              employeeId: row.employeeId,
              month,
              payrollBatchId: batch.id,
              runId: batch.id,
              status: 'draft',
              published: false,
              baseSalary: amounts.baseSalary,
              allowances: amounts.allowances,
              seniority: amounts.seniority,
              overtime: amounts.overtime,
              deductions: amounts.deductions,
              netPay: amounts.netPay,
              tax: amounts.tax,
              nssfEmployee: amounts.nssfEmployee,
              nssfEmployer: amounts.nssfEmployer,
              workedDays: row.workedDays,
              unpaidLeaveDays: row.unpaidLeaveDays,
              otHours: row.approvedOvertimeHours,
              calculationSnapshot: { ...row },
            };
          }),
        });
        await tx.auditLog.create({
          data: { module: 'payroll', action: 'create', actorId, targetId: batch.id, detail: `Payroll draft ${month}` },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || !['P2002', 'P2034'].includes(error.code)) throw error;
      if (!await this.prisma.payrollBatch.findUnique({ where: { month } })) {
        throw new ConflictException('Payroll inputs changed while creating the draft. Refresh the preview and try again');
      }
    }
    return this.preview(month);
  }
}
