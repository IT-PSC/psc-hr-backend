import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { PrismaService } from '../../common/prisma/prisma.service';
import { can, getScope } from '../../common/roles/can';
import type { CurrentUser, JwtPayload } from '../../common/roles/types';
import { todayYmdPhnomPenh } from '../../common/time/phnom-penh';
import { ApprovalsService } from '../approvals/approvals.service';

export interface TimesheetDay {
  date: string;
  checkIn: string | null;
  checkOut: string | null;
  hours: number;
  status: string;
}

export interface TimesheetSnapshot {
  attendance: TimesheetDay[];
  overtime: { date: string; hours: number }[];
}

const COMPANY = 'company';
const EMPLOYEE_SCOPE = 'employee:';
const WORK_STATUSES = new Set(['present', 'late', 'half_day']);

@Injectable()
export class TimesheetService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => ApprovalsService))
    private readonly approvals: ApprovalsService,
  ) {}

  private toCurrentUser(payload: JwtPayload): CurrentUser {
    return {
      employeeId: payload.employeeId ?? '',
      roles: payload.roles ?? [],
      departmentId: payload.departmentId,
      teamIds: payload.teamIds,
    };
  }

  monthRange(month: string) {
    if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new BadRequestException('month must be YYYY-MM');
    }
    const [year, number] = month.split('-').map(Number);
    const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
    return { gte: `${month}-01`, lte: `${month}-${last}` };
  }

  private employeeWhere(user: CurrentUser): Prisma.EmployeeWhereInput {
    switch (getScope(user, 'timesheet', 'view')) {
      case 'company':
        return {};
      case 'team':
        return { OR: [{ id: { in: [user.employeeId, ...(user.teamIds ?? [])] } }, { managerId: user.employeeId }] };
      case 'department':
        return user.departmentId ? { departmentId: user.departmentId } : { id: user.employeeId };
      default:
        return { id: user.employeeId };
    }
  }

  async readSnapshots(db: Prisma.TransactionClient, month: string, employeeIds: string[]) {
    const date = this.monthRange(month);
    const [attendance, overtime] = await Promise.all([
      db.attendanceDay.findMany({
        where: { employeeId: { in: employeeIds }, date },
        orderBy: { date: 'asc' },
      }),
      db.overtimeRequest.findMany({
        where: { employeeId: { in: employeeIds }, date, status: 'approved', includeInPayroll: true },
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const result = new Map(employeeIds.map((id) => [id, {
      attendance: [] as TimesheetDay[],
      overtime: [] as TimesheetSnapshot['overtime'],
    }]));
    for (const day of attendance) {
      result.get(day.employeeId)?.attendance.push({
        date: day.date,
        checkIn: day.checkIn?.toISOString() ?? null,
        checkOut: day.checkOut?.toISOString() ?? null,
        hours: day.hoursWorked == null && day.checkIn && day.checkOut
          ? Math.round((day.checkOut.getTime() - day.checkIn.getTime()) / 36_000) / 100
          : Number(day.hoursWorked ?? 0),
        status: day.status,
      });
    }
    for (const row of overtime) {
      result.get(row.employeeId)?.overtime.push({
        date: row.date,
        hours: Number(row.hoursToPay ?? row.hours),
      });
    }
    return result;
  }

  summarizeSnapshot(snapshot: TimesheetSnapshot) {
    const complete = snapshot.attendance.filter((day) => day.checkIn && day.checkOut);
    const missingDates = snapshot.attendance.filter((day) =>
      Boolean(day.checkIn) !== Boolean(day.checkOut) ||
      (WORK_STATUSES.has(day.status) && (!day.checkIn || !day.checkOut)),
    ).map((day) => day.date);
    const sum = (hours: number[]) => Math.round(hours.reduce((total, value) => total + value, 0) * 100) / 100;
    return {
      worked: sum(complete.map((day) => day.hours)),
      workedDays: complete.length,
      late: snapshot.attendance.filter((day) => day.status === 'late').length,
      absent: snapshot.attendance.filter((day) => day.status === 'absent').length,
      leaveDays: snapshot.attendance.filter((day) => day.status === 'leave').length,
      otHours: sum(snapshot.overtime.map((row) => row.hours)),
      missingDates,
    };
  }

  async summary(payload: JwtPayload, month: string, employeeId?: string) {
    this.monthRange(month);
    const user = this.toCurrentUser(payload);
    if (!can(user, 'timesheet', 'view')) throw new ForbiddenException('Missing permission: timesheet:view');

    const employees = await this.prisma.employee.findMany({
      where: { AND: [this.employeeWhere(user), employeeId ? { id: employeeId } : {}] },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
    if (employeeId && !employees.length) throw new ForbiddenException('Cannot view this timesheet');
    const ids = employees.map(({ id }) => id);
    const [live, lock, submissions] = await Promise.all([
      this.readSnapshots(this.prisma, month, ids),
      this.prisma.timesheetLock.findUnique({ where: { month } }),
      this.prisma.timesheetApproval.findMany({
        where: { month, scopeKey: { in: [COMPANY, ...ids.map((id) => EMPLOYEE_SCOPE + id)] } },
      }),
    ]);
    const decisionIds = submissions.flatMap((row) => row.approvalId ? [row.approvalId] : []);
    const decisions = await this.prisma.approvalRequest.findMany({
      where: { id: { in: decisionIds } },
      select: { id: true, note: true },
    });
    const notes = new Map(decisions.map(({ id, note }) => [id, note]));
    const byScope = new Map(submissions.map((row) => [row.scopeKey, row]));
    const items = employees.flatMap((employee) => {
      const current = live.get(employee.id)!;
      const submission = byScope.get(EMPLOYEE_SCOPE + employee.id);
      if (!current.attendance.length && !current.overtime.length && !submission) return [];
      const saved = submission?.snapshot as TimesheetSnapshot | null | undefined;
      const frozen = saved && (submission?.status === 'pending' || submission?.status === 'approved');
      const displayed = frozen ? saved : current;
      return [{
        employeeId: employee.id,
        employeeName: `${employee.firstName} ${employee.lastName}`,
        ...this.summarizeSnapshot(displayed),
        // Return the daily detail only for the selected employee or their own row.
        entries: employee.id === (employeeId ?? user.employeeId) ? displayed.attendance : undefined,
        approvedOvertime: employee.id === (employeeId ?? user.employeeId) ? displayed.overtime : undefined,
        submission: submission ? {
          id: submission.id,
          status: submission.status,
          approvalId: submission.approvalId,
          note: submission.approvalId ? notes.get(submission.approvalId) : null,
          decidedAt: submission.decidedAt,
          changedSinceSubmission: Boolean(saved && !isDeepStrictEqual(saved, current)),
        } : null,
      }];
    });
    const companyApproval = byScope.get(COMPANY);
    return {
      month,
      locked: Boolean(lock),
      lock,
      canSubmitOwn: Boolean(user.employeeId && can(user, 'timesheet', 'create', { employeeId: user.employeeId })),
      approval: getScope(user, 'timesheet', 'view') === 'company' && companyApproval
        ? { id: companyApproval.id, status: companyApproval.status }
        : null,
      items,
    };
  }

  async submit(payload: JwtPayload, month: string, company = false) {
    const user = this.toCurrentUser(payload);
    if (company ? getScope(user, 'timesheet', 'edit') !== 'company'
      : !user.employeeId || !can(user, 'timesheet', 'create', { employeeId: user.employeeId })) {
      throw new ForbiddenException('Missing permission: timesheet submit');
    }
    this.monthRange(month);
    if (month > todayYmdPhnomPenh().slice(0, 7)) {
      throw new BadRequestException('Cannot submit a future timesheet');
    }

    const requesterId = user.employeeId || payload.sub;
    const scopeKey = company ? COMPANY : EMPLOYEE_SCOPE + user.employeeId;
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (await tx.timesheetLock.findUnique({ where: { month } })) {
          throw new ConflictException('This timesheet month is locked');
        }
        const where = { month_scopeKey: { month, scopeKey } };
        const current = await tx.timesheetApproval.findUnique({ where });
        if (current?.status === 'pending' || current?.status === 'approved') {
          throw new ConflictException('This timesheet has already been submitted');
        }
        let snapshot: Prisma.InputJsonValue | undefined;
        if (!company) {
          const live = (await this.readSnapshots(tx, month, [user.employeeId])).get(user.employeeId)!;
          if (!live.attendance.length && !live.overtime.length) {
            throw new BadRequestException('There are no records to submit this month');
          }
          const { missingDates } = this.summarizeSnapshot(live);
          if (missingDates.length) {
            throw new BadRequestException('Resolve missing punches before submitting the timesheet');
          }
          snapshot = { attendance: live.attendance.map((day) => ({ ...day })), overtime: live.overtime.map((row) => ({ ...row })) };
        }
        const approval = await this.approvals.createInTx(tx, {
          type: 'timesheet',
          requesterId,
          summary: company ? `Company timesheet ${month}` : `Timesheet ${month}`,
          relatedId: `${month}:${scopeKey}`,
          relatedType: 'timesheet',
        });
        const data = { status: 'pending', requestedBy: requesterId, approvalId: approval.id, snapshot };
        return tx.timesheetApproval.upsert({
          where,
          create: { month, scopeKey, ...data },
          update: { ...data, decidedBy: null, decidedAt: null },
          select: { id: true, month: true, status: true, approvalId: true },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) {
        throw new ConflictException('Timesheet changed during submission. Refresh and check its status');
      }
      throw error;
    }
  }

  async lock(payload: JwtPayload, month: string) {
    const user = this.toCurrentUser(payload);
    if (getScope(user, 'timesheet', 'edit') !== 'company') {
      throw new ForbiddenException('Missing permission: timesheet:edit');
    }
    this.monthRange(month);
    const companyApproval = await this.prisma.timesheetApproval.findUnique({
      where: { month_scopeKey: { month, scopeKey: COMPANY } },
    });
    if (companyApproval?.status !== 'approved') {
      throw new ConflictException('Approve the company timesheet before locking the month');
    }
    return this.prisma.timesheetLock.upsert({
      where: { month },
      create: { month, lockedBy: payload.employeeId ?? payload.sub },
      update: { lockedBy: payload.employeeId ?? payload.sub, lockedAt: new Date() },
      select: { month: true, lockedBy: true, lockedAt: true },
    });
  }

  async applyApprovalDecision(
    tx: Prisma.TransactionClient,
    approvalId: string,
    status: 'approved' | 'rejected' | 'returned',
    payload: JwtPayload,
    decidedAt: Date,
    note?: string,
  ) {
    const row = await tx.timesheetApproval.findUnique({ where: { approvalId } });
    if (!row || row.status !== 'pending') {
      throw new ConflictException('This timesheet submission is no longer pending');
    }
    const user = this.toCurrentUser(payload);
    if (row.scopeKey.startsWith(EMPLOYEE_SCOPE)) {
      const employeeId = row.scopeKey.slice(EMPLOYEE_SCOPE.length);
      if (!can(user, 'timesheet', 'approve', { employeeId }) && getScope(user, 'timesheet', 'edit') !== 'company') {
        throw new ForbiddenException('Cannot decide this employee timesheet');
      }
      if (status === 'returned' && !note?.trim()) {
        throw new BadRequestException('A return note is required');
      }
      if (status === 'approved') {
        if (await tx.timesheetLock.findUnique({ where: { month: row.month } })) {
          throw new ConflictException('This timesheet month is locked');
        }
        const current = (await this.readSnapshots(tx, row.month, [employeeId])).get(employeeId);
        if (!isDeepStrictEqual(row.snapshot, current)) {
          throw new ConflictException('Attendance or approved overtime changed. Return the timesheet for resubmission');
        }
      }
    } else if (getScope(user, 'approvals', 'approve') !== 'company') {
      throw new ForbiddenException('Company timesheets require a company approver');
    }
    const changed = await tx.timesheetApproval.updateMany({
      where: { id: row.id, approvalId, status: 'pending' },
      data: { status, decidedBy: payload.employeeId ?? payload.sub, decidedAt },
    });
    if (!changed.count) throw new ConflictException('This timesheet submission was already decided');
  }
}
