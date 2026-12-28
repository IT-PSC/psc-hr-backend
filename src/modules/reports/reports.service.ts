import { BadRequestException, Injectable } from '@nestjs/common';
import { todayInPhnomPenh } from '../../common/dates';
import { PrismaService } from '../../common/prisma/prisma.service';
import { filterByScope, getScope } from '../../common/roles/can';
import type { CurrentUser, JwtPayload } from '../../common/roles/types';
import { FinanceService } from '../finance/finance.service';
import { money } from '../finance/money';
import { HrMonthlyQueryDto, HrTrendsQueryDto, TeamActivityQueryDto } from './dto/reports.dto';

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly finance: FinanceService,
  ) {}

  private toCurrentUser(payload: JwtPayload): CurrentUser {
    return {
      employeeId: payload.employeeId ?? '',
      roles: payload.roles ?? [],
      departmentId: payload.departmentId,
      teamIds: payload.teamIds,
    };
  }

  private async scopedEmployeeIds(payload?: JwtPayload): Promise<string[] | null> {
    if (!payload) return null;
    const user = this.toCurrentUser(payload);
    if (getScope(user, 'reports', 'view') === 'company') return null;
    const employees = await this.prisma.employee.findMany({
      select: { id: true, departmentId: true, managerId: true },
    });
    return filterByScope(
      user,
      'reports',
      'view',
      employees.map((row) => ({
        employeeId: row.id,
        departmentId: row.departmentId ?? undefined,
        managerId: row.managerId,
      })),
    ).map((row) => row.employeeId);
  }

  async teamActivity(query: TeamActivityQueryDto, payload: JwtPayload) {
    const { from, to, departmentId } = query;
    if (from > to) throw new BadRequestException('Start date must be on or before the end date');
    const today = todayInPhnomPenh();
    const employeeIds = await this.scopedEmployeeIds(payload);
    const employees = await this.prisma.employee.findMany({
      where: { id: employeeIds ? { in: employeeIds } : undefined, departmentId, status: { not: 'resigned' } },
      select: { id: true },
    });
    const employeeId = { in: employees.map((employee) => employee.id) };
    const date = { gte: from, lte: to };
    const [presentToday, attendance, leave, balances, overtime] = await Promise.all([
      this.prisma.attendanceDay.count({ where: { employeeId, date: today, status: { in: ['present', 'late'] } } }),
      this.prisma.attendanceDay.groupBy({
        by: ['status'],
        where: { employeeId, date, status: { notIn: ['weekend', 'holiday'] } },
        _count: { _all: true },
      }),
      this.prisma.leaveRequest.groupBy({
        by: ['status'],
        where: { employeeId, startDate: { lte: new Date(to) }, endDate: { gte: new Date(from) } },
        _count: { _all: true },
      }),
      this.prisma.leaveBalance.groupBy({
        by: ['leaveTypeId'],
        where: { employeeId, year: Number(to.slice(0, 4)) },
        _sum: { remaining: true },
      }),
      this.prisma.overtimeRequest.aggregate({
        where: { employeeId, date, status: 'approved' },
        _sum: { hours: true },
      }),
    ]);
    const attendanceCounts = countMap(attendance);
    const recorded = attendance.reduce((total, row) => total + row._count._all, 0);
    const attended = (attendanceCounts.present ?? 0) + (attendanceCounts.late ?? 0) + (attendanceCounts.leave ?? 0);
    return {
      presentToday,
      attendanceRate: recorded ? Math.round(attended / recorded * 1000) / 10 : 0,
      leaveByStatus: countMap(leave),
      leaveBalances: Object.fromEntries(balances.map((row) => [row.leaveTypeId, Number(row._sum.remaining ?? 0)])),
      overtimeHours: Number(overtime._sum.hours ?? 0),
    };
  }

  async hrSummary(payload?: JwtPayload) {
    const today = todayInPhnomPenh();
    const employeeIds = await this.scopedEmployeeIds(payload);
    const employeeWhere = employeeIds ? { id: { in: employeeIds } } : undefined;
    const relatedWhere = employeeIds ? { employeeId: { in: employeeIds } } : undefined;
    const [byStatus, departments, leave, attendance, contracts, probationOpen] =
      await Promise.all([
        this.prisma.employee.groupBy({
          by: ['status'],
          where: employeeWhere,
          _count: { _all: true },
        }),
        this.prisma.department.findMany({
          select: {
            id: true,
            code: true,
            name: true,
            employees: employeeIds
              ? { where: { id: { in: employeeIds } }, select: { id: true } }
              : { select: { id: true } },
          },
          orderBy: { code: 'asc' },
        }),
        this.prisma.leaveRequest.groupBy({
          by: ['status'],
          where: relatedWhere,
          _count: { _all: true },
        }),
        this.prisma.attendanceDay.groupBy({
          by: ['status'],
          where: { date: today, ...(relatedWhere ?? {}) },
          _count: { _all: true },
        }),
        this.prisma.employmentContract.groupBy({
          by: ['status'],
          where: relatedWhere,
          _count: { _all: true },
        }),
        this.prisma.probationCase.count({
          where: {
            status: { in: ['pending_eval', 'active', 'extended'] },
            ...(relatedWhere ?? {}),
          },
        }),
      ]);

    return {
      generatedAt: new Date().toISOString(),
      today,
      headcount: countMap(byStatus),
      departments: departments.map((department) => ({
        id: department.id,
        code: department.code,
        name: department.name,
        employees: department.employees.length,
      })),
      leave: countMap(leave),
      attendanceToday: countMap(attendance),
      contracts: countMap(contracts),
      probationOpen,
    };
  }

  async financeSummary() {
    const summary = await this.finance.summary();
    const [journals, invoices, receiptsPending, tax, openShifts, unmatchedBank] =
      await Promise.all([
        this.prisma.finJournal.groupBy({
          by: ['status'],
          _count: { _all: true },
        }),
        this.prisma.finInvoice.groupBy({
          by: ['status'],
          _count: { _all: true },
        }),
        this.prisma.finReceipt.count({
          where: { confirmationStatus: 'pending' },
        }),
        this.prisma.finTaxScheduleLine.aggregate({
          _sum: { outstanding: true, amount: true },
        }),
        this.prisma.finShift.count({ where: { status: 'open' } }),
        this.prisma.finBankStatementLine.count({
          where: { matchStatus: 'unmatched' },
        }),
      ]);

    return {
      generatedAt: new Date().toISOString(),
      ...summary,
      journals: countMap(journals),
      invoices: countMap(invoices),
      receiptsPending,
      taxOutstanding: money(tax._sum.outstanding ?? 0),
      taxAmount: money(tax._sum.amount ?? 0),
      openShifts,
      unmatchedBankLines: unmatchedBank,
    };
  }

  async hrMonthly(query: HrMonthlyQueryDto = {}, payload?: JwtPayload) {
    const today = todayInPhnomPenh();
    const [todayYear, todayMonth] = today.split('-').map((part) => Number(part));
    return this.monthSnapshot(
      query.year ?? todayYear,
      query.month ?? todayMonth,
      payload,
      query.departmentId,
    );
  }

  async hrTrends(query: HrTrendsQueryDto = {}, payload?: JwtPayload) {
    const months = query.months ?? 6;
    const today = todayInPhnomPenh();
    const [year, month] = today.split('-').map((part) => Number(part));
    const items = [];
    for (let offset = months - 1; offset >= 0; offset -= 1) {
      const shifted = shiftMonth(year, month, -offset);
      items.push(await this.monthSnapshot(shifted.year, shifted.month, payload));
    }
    return { months, items };
  }

  private async monthSnapshot(year: number, month: number, payload?: JwtPayload, departmentId?: string) {
    const bounds = monthBounds(year, month);
    const activeStatuses = ['active', 'probation', 'on_leave'];
    const scopedIds = await this.scopedEmployeeIds(payload);
    const employeeIds = departmentId
      ? (await this.prisma.employee.findMany({
          where: { departmentId, id: scopedIds ? { in: scopedIds } : undefined },
          select: { id: true },
        })).map((employee) => employee.id)
      : scopedIds;
    const idFilter = employeeIds ? { id: { in: employeeIds } } : {};
    const relatedFilter = employeeIds ? { employeeId: { in: employeeIds } } : {};
    const [headcount, newHires, exits, attendance, leaves] = await Promise.all([
      this.prisma.employee.count({
        where: {
          AND: [
            idFilter,
            { OR: [{ startDate: null }, { startDate: { lte: bounds.end } }] },
            {
              OR: [
                { status: { in: activeStatuses } },
                { lastWorkingDay: { gte: bounds.start, lte: bounds.end } },
              ],
            },
          ],
        },
      }),
      this.prisma.employee.count({
        where: { ...idFilter, startDate: { gte: bounds.start, lte: bounds.end } },
      }),
      this.prisma.employee.count({
        where: {
          ...idFilter,
          lastWorkingDay: { gte: bounds.start, lte: bounds.end },
        },
      }),
      this.prisma.attendanceDay.groupBy({
        by: ['status'],
        where: {
          date: { gte: bounds.startStr, lte: bounds.endStr },
          ...relatedFilter,
        },
        _count: { _all: true },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          status: 'approved',
          startDate: { lte: bounds.end },
          endDate: { gte: bounds.start },
          ...relatedFilter,
        },
        select: { days: true },
      }),
    ]);

    const attendanceCounts = countMap(attendance);
    const recorded = Object.values(attendanceCounts).reduce((sum, n) => sum + n, 0);
    const attended = ['present', 'late', 'half_day', 'wfh', 'remote'].reduce(
      (sum, status) => sum + (attendanceCounts[status] ?? 0),
      0,
    );
    const leaveDays =
      Math.round(leaves.reduce((sum, row) => sum + Number(row.days), 0) * 100) / 100;

    return {
      year,
      month,
      period: bounds.label,
      headcount,
      attendanceRate: recorded === 0 ? 0 : Math.round((attended / recorded) * 1000) / 1000,
      attendance: { recorded, attended, byStatus: attendanceCounts },
      leaveDays,
      newHires,
      exits,
    };
  }
}

function countMap(rows: { status: string; _count: { _all: number } }[]) {
  const out: Record<string, number> = {};
  for (const row of rows) out[row.status] = row._count._all;
  return out;
}

function monthBounds(year: number, month: number) {
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
  const label = `${year}-${String(month).padStart(2, '0')}`;
  return {
    start,
    end,
    startStr: `${label}-01`,
    endStr: end.toISOString().slice(0, 10),
    label,
  };
}

function shiftMonth(year: number, month: number, delta: number) {
  const shifted = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1 };
}
