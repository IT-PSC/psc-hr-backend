import { ForbiddenException, Injectable } from '@nestjs/common';
import { todayInPhnomPenh } from '../../common/dates';
import { PrismaService } from '../../common/prisma/prisma.service';
import { can, getScope } from '../../common/roles/can';
import type { CurrentUser, JwtPayload, Scope } from '../../common/roles/types';
import { FinanceService } from '../finance/finance.service';

const ACTIVE = ['active', 'probation', 'on_leave'];

export type DashboardSummaryResult = {
  generatedAt: string;
  today: string;
  scope: Scope;
  headcount: number | null;
  employeesByStatus: Record<string, number>;
  contractsByType?: Record<string, number>;
  pendingApprovals: number | null;
  leavePending: number | null;
  attendanceToday: Record<string, number>;
  helpdeskOpen: number | null;
  complianceOpen: number | null;
  finance?: {
    currency: string;
    cashOnHand: number;
    receivables: number;
    payablesOpen: number;
    payrollAccrual: number;
  };
};

@Injectable()
export class DashboardService {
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

  async summary(payload: JwtPayload): Promise<DashboardSummaryResult> {
    const user = this.toCurrentUser(payload);
    const scope = getScope(user, 'dashboard', 'view');
    if (!scope) {
      throw new ForbiddenException('Missing permission: dashboard:view');
    }

    const today = todayInPhnomPenh();
    const generatedAt = new Date().toISOString();

    if (scope === 'own') {
      return this.ownSummary(user, today, generatedAt);
    }
    if (scope === 'team') {
      return this.teamSummary(user, today, generatedAt);
    }
    return this.companySummary(user, today, generatedAt);
  }

  private async ownSummary(
    user: CurrentUser,
    today: string,
    generatedAt: string,
  ): Promise<DashboardSummaryResult> {
    const meId = user.employeeId;
    if (!meId) {
      return {
        generatedAt,
        today,
        scope: 'own',
        headcount: null,
        employeesByStatus: {},
        pendingApprovals: null,
        leavePending: null,
        attendanceToday: {},
        helpdeskOpen: null,
        complianceOpen: null,
      };
    }

    const [me, attendance, myPendingLeave, myOpenTickets] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: meId },
        select: { status: true },
      }),
      this.prisma.attendanceDay.groupBy({
        by: ['status'],
        where: { date: today, employeeId: meId },
        _count: { _all: true },
      }),
      this.prisma.leaveRequest.count({
        where: { employeeId: meId, status: 'pending' },
      }),
      this.prisma.helpdeskTicket.count({
        where: {
          employeeId: meId,
          status: { in: ['open', 'in_progress', 'reopened'] },
        },
      }),
    ]);

    const byStatus: Record<string, number> = {};
    if (me) byStatus[me.status] = 1;
    const headcount = me && ACTIVE.includes(me.status) ? 1 : 0;

    const attendanceToday: Record<string, number> = {};
    for (const row of attendance) attendanceToday[row.status] = row._count._all;

    return {
      generatedAt,
      today,
      scope: 'own',
      headcount,
      employeesByStatus: byStatus,
      pendingApprovals: null,
      leavePending: myPendingLeave,
      attendanceToday,
      helpdeskOpen: myOpenTickets,
      complianceOpen: null,
    };
  }

  private async teamSummary(
    user: CurrentUser,
    today: string,
    generatedAt: string,
  ): Promise<DashboardSummaryResult> {
    const meId = user.employeeId;
    const teamWhere = {
      OR: [
        ...(meId ? [{ managerId: meId }] : []),
        ...(user.teamIds?.length ? [{ id: { in: user.teamIds } }] : []),
        ...(meId ? [{ id: meId }] : []),
      ],
    };

    const team =
      teamWhere.OR.length > 0
        ? await this.prisma.employee.findMany({
            where: teamWhere,
            select: { id: true, status: true },
          })
        : [];
    const teamIds = team.map((e) => e.id);

    const byStatus: Record<string, number> = {};
    for (const row of team) {
      byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    }
    const headcount = ACTIVE.reduce((sum, status) => sum + (byStatus[status] ?? 0), 0);

    if (teamIds.length === 0) {
      return {
        generatedAt,
        today,
        scope: 'team',
        headcount: 0,
        employeesByStatus: byStatus,
        pendingApprovals: 0,
        leavePending: 0,
        attendanceToday: {},
        helpdeskOpen: null,
        complianceOpen: null,
      };
    }

    const [attendance, leavePending, pendingApprovals] = await Promise.all([
      this.prisma.attendanceDay.groupBy({
        by: ['status'],
        where: { date: today, employeeId: { in: teamIds } },
        _count: { _all: true },
      }),
      this.prisma.leaveRequest.count({
        where: { employeeId: { in: teamIds }, status: 'pending' },
      }),
      // Team members' open approval requests (step-level assignee lives in SPA store)
      this.prisma.approvalRequest.count({
        where: { status: 'pending', requesterId: { in: teamIds } },
      }),
    ]);

    const attendanceToday: Record<string, number> = {};
    for (const row of attendance) attendanceToday[row.status] = row._count._all;

    return {
      generatedAt,
      today,
      scope: 'team',
      headcount,
      employeesByStatus: byStatus,
      pendingApprovals,
      leavePending,
      attendanceToday,
      helpdeskOpen: null,
      complianceOpen: null,
    };
  }

  private async companySummary(
    user: CurrentUser,
    today: string,
    generatedAt: string,
  ): Promise<DashboardSummaryResult> {
    const includeFinance = can(user, 'finance', 'view');

    const [
      employees,
      contracts,
      pendingApprovals,
      leavePending,
      attendance,
      helpdeskOpen,
      complianceOpen,
      finance,
    ] = await Promise.all([
      this.prisma.employee.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
      this.prisma.employmentContract.findMany({
        where: {
          status: 'active',
          startDate: { lte: today },
          OR: [{ endDate: null }, { endDate: { gte: today } }],
          employee: { status: { in: ACTIVE } },
        },
        orderBy: [{ startDate: 'desc' }, { id: 'desc' }],
        distinct: ['employeeId'],
        select: { employeeId: true, contractType: true },
      }),
      this.prisma.approvalRequest.count({ where: { status: 'pending' } }),
      this.prisma.leaveRequest.count({ where: { status: 'pending' } }),
      this.prisma.attendanceDay.groupBy({
        by: ['status'],
        where: { date: today },
        _count: { _all: true },
      }),
      this.prisma.helpdeskTicket.count({
        where: { status: { in: ['open', 'in_progress', 'reopened'] } },
      }),
      this.prisma.complianceItem.count({
        where: { status: { in: ['due', 'overdue'] } },
      }),
      includeFinance ? this.finance.summary() : Promise.resolve(null),
    ]);

    const byStatus: Record<string, number> = {};
    for (const row of employees) byStatus[row.status] = row._count._all;
    const headcount = ACTIVE.reduce((sum, status) => sum + (byStatus[status] ?? 0), 0);

    const attendanceToday: Record<string, number> = {};
    for (const row of attendance) attendanceToday[row.status] = row._count._all;

    const contractsByType: Record<string, number> = {};
    for (const contract of contracts) {
      const type = contract.contractType === 'fixed' ? 'fixed_term' : contract.contractType;
      if (type) contractsByType[type] = (contractsByType[type] ?? 0) + 1;
    }

    const result: DashboardSummaryResult = {
      generatedAt,
      today,
      scope: 'company',
      headcount,
      employeesByStatus: byStatus,
      contractsByType,
      pendingApprovals,
      leavePending,
      attendanceToday,
      helpdeskOpen,
      complianceOpen,
    };

    if (finance) {
      result.finance = {
        currency: finance.currency,
        cashOnHand: finance.cashOnHand,
        receivables: finance.receivables,
        payablesOpen: finance.payablesOpen,
        payrollAccrual: finance.payrollAccrual,
      };
    }

    return result;
  }
}
