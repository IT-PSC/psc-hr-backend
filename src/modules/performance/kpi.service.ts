import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { getScope } from '../../common/roles/can';
import type { CurrentUser, JwtPayload } from '../../common/roles/types';
import { formatTimePhnomPenh, todayYmdPhnomPenh } from '../../common/time/phnom-penh';
import { NotificationsService } from '../notifications/notifications.service';
import type { UpdateKpiDto } from './dto/kpi.dto';

const employeeSelect = { id: true, firstName: true, lastName: true, employeeCode: true } as const;
const manualCategories = ['dress', 'misconduct', 'teamwork'] as const;

function monthOffset(month: string, offset: number) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0, 7);
}

function minutes(time?: string | null) {
  const parts = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/.exec(time?.trim() ?? '');
  if (!parts || Number(parts[1]) > 23) return undefined;
  return Number(parts[1]) * 60 + Number(parts[2]) + Number(parts[3] ?? 0) / 60;
}

@Injectable()
export class KpiService {
  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationsService) {}

  private validateMonth(month: string) {
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || month > todayYmdPhnomPenh().slice(0, 7)) {
      throw new BadRequestException('Select a valid month through the current month');
    }
  }

  private asUser(user: JwtPayload): CurrentUser {
    return {
      employeeId: user.employeeId ?? '',
      roles: user.roles ?? [],
      departmentId: user.departmentId,
      teamIds: user.teamIds,
    };
  }

  private isHr(user: JwtPayload) {
    const current = this.asUser(user);
    return getScope(current, 'performance', 'edit') === 'company' ||
      getScope(current, 'performance', 'view') === 'company';
  }

  private canManage(user: JwtPayload, employeeId: string) {
    const scope = getScope(this.asUser(user), 'performance', 'edit') ??
      getScope(this.asUser(user), 'performance', 'view');
    if (scope === 'company') return true;
    if (scope === 'team' || scope === 'department') {
      return employeeId !== user.employeeId && (user.teamIds ?? []).includes(employeeId);
    }
    return false;
  }

  async list(month: string, user: JwtPayload) {
    this.validateMonth(month);
    const hr = this.isHr(user);
    const scope = getScope(this.asUser(user), 'performance', 'view');
    const teamIds = scope === 'team' || scope === 'department'
      ? (user.teamIds ?? []).filter(id => id !== user.employeeId)
      : [];
    const employees = await this.prisma.employee.findMany({
      where: hr ? {
        OR: [{ status: 'active' }, { kpiScorecards: { some: { month } } }],
      } : { OR: [
        { id: { in: teamIds }, OR: [{ status: 'active' }, { kpiScorecards: { some: { month } } }] },
        { id: user.employeeId ?? '', kpiScorecards: { some: { month, publishedAt: { not: null } } } },
      ] },
      select: {
        ...employeeSelect,
        kpiScorecards: { where: { month }, select: { publishedAt: true, score: true } },
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
    });
    return { canPublish: hr, ownOnly: scope === 'own' || !scope, items: employees.map(({ kpiScorecards: [card], ...employee }) => ({
      ...employee, score: card?.score ?? null,
      status: card?.publishedAt ? 'published' : card ? 'draft' : 'not_started',
      canEdit: this.canManage(user, employee.id),
    })) };
  }

  private async calculate(db: Prisma.TransactionClient, employeeId: string, month: string, notes: Record<string, string>) {
    const date = { gte: month + '-01', lt: monthOffset(month, 1) + '-01' };
    const [attendance, roster, shifts, settings, leave, holidays] = await Promise.all([
      db.attendanceDay.findMany({ where: { employeeId, date }, orderBy: { date: 'asc' } }),
      db.rosterEntry.findMany({ where: { employeeId, date, period: { status: 'published' } }, orderBy: { periodId: 'desc' } }),
      db.shiftCode.findMany(),
      db.platformSettings.findUnique({ where: { id: 'default' }, select: { workStart: true } }),
      db.leaveRequest.findMany({
        where: { employeeId, status: { in: ['approved', 'pending'] }, halfDay: false,
          startDate: { lt: new Date(date.lt) }, endDate: { gte: new Date(date.gte) } },
        select: { startDate: true, endDate: true },
      }),
      db.publicHoliday.findMany({ where: { date }, select: { date: true } }),
    ]);
    const shiftByCode = new Map(shifts.map(shift => [shift.id, shift]));
    const schedule = new Map<string, (typeof shifts)[number] | undefined>();
    for (const entry of roster) {
      if (!schedule.has(entry.date)) schedule.set(entry.date, shiftByCode.get(entry.shiftCode));
    }
    const lateDates: string[] = [];
    const absentDates: string[] = [];
    const today = todayYmdPhnomPenh();
    for (const row of attendance) {
      const shift = schedule.get(row.date);
      if (shift?.isOff || row.date > today) continue;
      const start = minutes(shift?.timeRange?.split(/[–—-]/)[0]) ?? minutes(settings?.workStart) ?? 480;
      if (row.checkIn && (minutes(formatTimePhnomPenh(row.checkIn)) ?? 0) - start > 30) {
        lateDates.push(row.date);
      }
    }
    const attendanceByDate = new Map(attendance.map(row => [row.date, row]));
    const holidayDates = new Set(holidays.map(holiday => holiday.date));
    const possibleAbsences = new Set([
      ...attendance.filter(row => row.status === 'absent').map(row => row.date),
      ...[...schedule].filter(([, shift]) => shift && !shift.isOff).map(([day]) => day),
    ]);
    for (const day of possibleAbsences) {
      const punches = attendanceByDate.get(day);
      if (day >= today || holidayDates.has(day) || schedule.get(day)?.isOff) continue;
      if (punches && (punches.checkIn || punches.checkOut || punches.status !== 'absent')) continue;
      const date = new Date(day);
      if (!leave.some(request => request.startDate <= date && request.endDate >= date)) absentDates.push(day);
    }
    absentDates.sort();
    const deductions = [
      ...(lateDates.length >= 3 ? ['late'] : []),
      ...(absentDates.length > 2 ? ['absence'] : []),
      ...manualCategories.filter(category => Boolean(notes[category])),
    ];
    return { lateDates, absentDates, deductions, score: 100 - deductions.length * 20 };
  }

  async detail(month: string, employeeId: string, user: JwtPayload) {
    this.validateMonth(month);
    const canEdit = this.canManage(user, employeeId);
    if (!canEdit && employeeId !== user.employeeId) throw new ForbiddenException();
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId }, select: employeeSelect,
    });
    if (!employee) throw new NotFoundException();
    const card = await this.prisma.kpiScorecard.findUnique({ where: { employeeId_month: { employeeId, month } } });
    if (!canEdit && !card?.publishedAt) throw new NotFoundException('KPI result has not been published');
    const notes = (card?.notes ?? {}) as Record<string, string>;
    const result = card?.publishedAt ? card.result : await this.calculate(this.prisma, employeeId, month, notes);
    const zeroCount = canEdit && card?.publishedAt && card.score === 0
      ? await this.prisma.kpiScorecard.count({
        where: { employeeId, month: { in: [monthOffset(month, -1), monthOffset(month, -2)] }, score: 0, publishedAt: { not: null } },
      }) : 0;
    const salaryContext = this.isHr(user) ? await this.salaryContext(employeeId, month) : undefined;
    const history = await this.presentHistory(card?.history, canEdit);
    return {
      employee, notes, result, revision: card?.revision ?? 0,
      publishedAt: card?.publishedAt ?? null,
      history,
      managementReview: zeroCount === 2,
      salaryContext,
    };
  }

  private async presentHistory(history: Prisma.JsonValue | undefined, canEdit: boolean) {
    if (!Array.isArray(history) || history.length === 0) return [];
    const events = history as { actorId: string; action: string; at: string; reason?: string }[];
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(events.map((event) => event.actorId))] } },
      select: {
        id: true,
        employee: { select: { firstName: true, lastName: true, avatarUrl: true } },
        roles: { select: { role: true } },
      },
    });
    const actors = new Map(users.map((user) => [user.id, user]));
    return events.map((event) => {
      const actor = actors.get(event.actorId);
      const employee = actor?.employee;
      const name = employee && `${employee.firstName} ${employee.lastName}`.trim();
      return {
        action: event.action,
        at: event.at,
        ...(canEdit ? event : {}),
        actorName: name || (actor?.roles.some(({ role }) => role === 'system_admin')
          ? 'PSC Administrator' : actor ? 'PSC Staff' : 'Unknown account'),
        actorAvatarUrl: employee?.avatarUrl ?? null,
      };
    });
  }

  private async salaryContext(employeeId: string, month: string) {
    const nextMonth = new Date(monthOffset(month, 1) + '-01T00:00:00Z');
    const monthEnd = new Date(nextMonth.getTime() - 86_400_000).toISOString().slice(0, 10);
    const today = todayYmdPhnomPenh();
    const asOf = monthEnd < today ? monthEnd : today;
    const [employee, contract] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { jobLevel: true, position: { select: { name: true } } },
      }),
      this.prisma.employmentContract.findFirst({
        where: {
          employeeId, startDate: { lte: asOf },
          AND: [
            { OR: [{ endDate: null }, { endDate: { gte: asOf } }] },
            { OR: [
              { status: 'active' },
              { status: 'expired', endDate: { gte: asOf } },
              { status: 'archived', signedAt: { not: null }, endDate: { gte: asOf } },
            ] },
          ],
        },
        select: { id: true, title: true, salary: true },
        orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    return {
      position: employee?.position?.name ?? null,
      jobLevel: employee?.jobLevel ?? null,
      asOf,
      contract: contract ? {
        id: contract.id, title: contract.title,
        basicSalary: contract.salary === null ? null : Number(contract.salary),
      } : null,
    };
  }

  async update(month: string, employeeId: string, user: JwtPayload, dto: UpdateKpiDto) {
    this.validateMonth(month);
    if (!this.canManage(user, employeeId) || (dto.action !== 'save' && !this.isHr(user))) {
      throw new ForbiddenException();
    }
    const reason = dto.reason?.trim();
    if (dto.action === 'reopen' && !reason) throw new BadRequestException('Enter a reason for reopening');
    const key = { employeeId, month };
    try {
      await this.prisma.$transaction(async tx => {
        const employee = await tx.employee.findUnique({ where: { id: employeeId }, select: { id: true } });
        if (!employee) throw new NotFoundException();
        const card = await tx.kpiScorecard.findUnique({ where: { employeeId_month: key } });
        if ((card?.revision ?? 0) !== dto.revision) throw new ConflictException('Scorecard changed. Reload and try again.');
        if (Boolean(card?.publishedAt) !== (dto.action === 'reopen')) {
          throw new ConflictException('Reload the scorecard to see its current status');
        }
        const previousNotes = (card?.notes ?? {}) as Record<string, string>;
        const notes = Object.fromEntries(manualCategories.map(category => [
          category, dto.action === 'save' ? (dto[category] ?? previousNotes[category] ?? '').trim() : previousNotes[category] ?? '',
        ]));
        const result = dto.action === 'publish' ? await this.calculate(tx, employeeId, month, notes) : null;
        const revision = dto.revision + 1;
        const at = new Date();
        const history = [
          ...((card?.history ?? []) as Prisma.JsonArray),
          { action: dto.action, actorId: user.sub, at: at.toISOString(),
            notes, ...(reason ? { reason } : {}),
            ...(result ? { result } : {}) },
        ] as Prisma.InputJsonArray;
        const data = { revision, notes, history, result: result ?? Prisma.DbNull,
          score: result?.score ?? null, publishedAt: result ? at : null };
        if (card) {
          const updated = await tx.kpiScorecard.updateMany({ where: { ...key, revision: dto.revision }, data });
          if (!updated.count) throw new ConflictException('Scorecard changed. Reload and try again.');
        } else {
          await tx.kpiScorecard.create({ data: { ...key, ...data } });
        }
        if (result) {
          await this.notifications.recordForEmployees(tx, [employeeId], user.sub, {
            title: 'KPI result published', message: `Your KPI result for ${month} is available.`,
            link: `/performance?month=${month}`, dedupKey: `kpi:${employeeId}:${month}:${revision}`,
          });
        }
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Scorecard changed. Reload and try again.');
      }
      throw error;
    }
    return this.detail(month, employeeId, user);
  }
}
