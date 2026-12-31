import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { can, filterByScope, getScope } from '../../common/roles/can';
import type { CurrentUser, JwtPayload } from '../../common/roles/types';
import {
  PHNOM_PENH_TZ,
  formatTimePhnomPenh,
  todayYmdPhnomPenh,
} from '../../common/time/phnom-penh';
import { correctionPunches } from './correction-punches';
import { punchMetadata, type PunchPosition } from './punch-location';
import { ApprovalsService } from '../approvals/approvals.service';
import { assertSalaryPeriodOpen } from '../../common/payroll-lock';
import {
  CreateAttendanceCorrectionDto,
  UpdateAttendanceCorrectionDto,
  CreateShiftSwapDto,
} from './dto/attendance-ops.dto';

type PunchTimingRow = { employeeId: string; date: string; status: string; checkIn: Date | null; checkOut: Date | null };

@Injectable()
export class TimeService {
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

  private requireEmployeeId(payload: JwtPayload): string {
    if (!payload.employeeId) {
      throw new BadRequestException('User is not linked to an employee');
    }
    return payload.employeeId;
  }

  private mapRow(row: {
    id: string;
    employeeId: string;
    date: string;
    checkIn: Date | null;
    checkOut: Date | null;
    hoursWorked: Prisma.Decimal | null;
    overtimeHours: Prisma.Decimal | null;
    status: string;
    checkInMeta: Prisma.JsonValue | null;
    checkOutMeta: Prisma.JsonValue | null;
    timezone: string;
  }) {
    return {
      id: row.id,
      employeeId: row.employeeId,
      date: row.date,
      checkIn: row.checkIn?.toISOString() ?? null,
      checkOut: row.checkOut?.toISOString() ?? null,
      hoursWorked: row.hoursWorked != null ? Number(row.hoursWorked) : 0,
      overtimeHours: row.overtimeHours != null ? Number(row.overtimeHours) : 0,
      status: row.status,
      checkInMeta: row.checkInMeta,
      checkOutMeta: row.checkOutMeta,
      timezone: row.timezone,
    };
  }

  private calcHours(checkIn: Date, checkOut: Date): number {
    const ms = checkOut.getTime() - checkIn.getTime();
    return Math.round((ms / 3_600_000) * 100) / 100;
  }

  async today(payload: JwtPayload) {
    const employeeId = this.requireEmployeeId(payload);
    const user = this.toCurrentUser(payload);
    if (
      !can(user, 'attendance', 'view', {
        employeeId,
      })
    ) {
      throw new ForbiddenException('Missing permission: attendance:view');
    }
    const now = new Date();
    const date = todayYmdPhnomPenh(now);
    const current = await this.prisma.attendanceDay.findUnique({
      where: { employeeId_date: { employeeId, date } },
    });
    const row = current?.checkIn ? current : await this.overnightPunch(employeeId, now) ?? current;
    if (!row) {
      return {
        id: null,
        employeeId,
        date,
        checkIn: null,
        checkOut: null,
        hoursWorked: 0,
        overtimeHours: 0,
        status: 'present',
        ...await this.punchTiming({ employeeId, date, status: 'present', checkIn: null, checkOut: null }),
        checkInMeta: null,
        checkOutMeta: null,
        timezone: PHNOM_PENH_TZ,
      };
    }
    return { ...this.mapRow(row), ...await this.punchTiming(row) };
  }

  private async readPunchPolicy() {
    const settings = await this.prisma.platformSettings.findUnique({ where: { id: 'default' } });
    const offices = settings?.checkInAllowLocation
      ? await this.prisma.officeLocation.findMany({
          select: { id: true, name: true, nameKm: true, latitude: true, longitude: true, radiusMetres: true },
        })
      : [];
    return {
      settings,
      offices: offices.map((office) => ({
        ...office,
        nameKm: office.nameKm ?? office.name,
        latitude: Number(office.latitude),
        longitude: Number(office.longitude),
      })),
    };
  }

  async punchPolicy() {
    const { settings, offices } = await this.readPunchPolicy();
    return {
      settings: {
        allowButton: settings?.checkInAllowButton ?? true,
        allowQr: settings?.checkInAllowQr ?? true,
        allowLocation: settings?.checkInAllowLocation ?? false,
        outsidePolicy: settings?.outsidePolicy === 'block' ? 'block' : 'allow_with_reason',
        locationRequired: settings?.locationRequired === 'block' ? 'block' : 'flag',
      },
      offices,
    };
  }

  private async workSchedule(employeeId: string, date: string) {
    const assignment = await this.prisma.rosterEntry.findFirst({
      where: { employeeId, date, period: { status: 'published' } },
      orderBy: { periodId: 'desc' },
      select: { shiftCode: true },
    });
    if (!assignment?.shiftCode) return [];
    const shift = await this.prisma.shiftCode.findUnique({ where: { id: assignment.shiftCode } });
    return shift?.isOff ? [] : (shift?.timeRange ?? '').split(/[–—-]/).map((time) => this.normalizeHm(time, ''));
  }

  private async punchTiming(row: PunchTimingRow) {
    const shift = await this.workSchedule(row.employeeId, row.date);
    const settings = await this.prisma.platformSettings.findUnique({
      where: { id: 'default' }, select: { workStart: true, workEnd: true },
    });
    return this.calculatePunchTiming(row, shift, settings);
  }

  private calculatePunchTiming(row: PunchTimingRow, [start, end]: string[], settings: { workStart: string | null; workEnd: string | null } | null) {
    const late = row.status === 'late' && row.checkIn;
    const workStart = start || this.normalizeHm(settings?.workStart, '08:00');
    const workEnd = end || this.normalizeHm(settings?.workEnd, '17:00');
    const scheduledStart = new Date(`${row.date}T${workStart}:00+07:00`).getTime();
    const scheduledEnd = new Date(`${row.date}T${workEnd}:00+07:00`).getTime();
    const endTime = scheduledEnd + (workEnd < workStart ? 86_400_000 : 0);
    const minutes = (ms: number) => Math.max(0, Math.floor(ms / 60_000));
    return {
      scheduledStart: workStart,
      scheduledEnd: workEnd,
      lateCheckInMinutes: late ? minutes(late.getTime() - scheduledStart) : null,
      earlyCheckOutMinutes: row.checkOut ? minutes(endTime - Math.floor(row.checkOut.getTime() / 60_000) * 60_000) : null,
    };
  }

  private async timingById(rows: (PunchTimingRow & { id: string })[]) {
    if (!rows.length) return new Map<string, ReturnType<TimeService['calculatePunchTiming']>>();
    const [settings, entries, shifts] = await Promise.all([
      this.prisma.platformSettings.findUnique({
        where: { id: 'default' }, select: { workStart: true, workEnd: true },
      }),
      this.prisma.rosterEntry.findMany({
        where: {
          employeeId: { in: [...new Set(rows.map((row) => row.employeeId))] },
          date: { in: [...new Set(rows.map((row) => row.date))] },
          period: { status: 'published' },
        },
        orderBy: { periodId: 'desc' },
        select: { employeeId: true, date: true, shiftCode: true },
      }),
      this.prisma.shiftCode.findMany(),
    ]);
    const codes = new Map<string, string>();
    for (const entry of entries) {
      const key = `${entry.employeeId}:${entry.date}`;
      if (!codes.has(key)) codes.set(key, entry.shiftCode);
    }
    const schedules = new Map(shifts.map((shift) => [
      shift.id, shift.isOff ? [] : (shift.timeRange ?? '').split(/[–—-]/).map((time) => this.normalizeHm(time, '')),
    ]));
    return new Map(rows.map((row) => [
      row.id, this.calculatePunchTiming(row, schedules.get(codes.get(`${row.employeeId}:${row.date}`) ?? '') ?? [], settings),
    ]));
  }

  private async overnightPunch(employeeId: string, now: Date, includeCompleted = false) {
    const date = todayYmdPhnomPenh(now);
    const previousDate = todayYmdPhnomPenh(new Date(now.getTime() - 86_400_000));
    const previous = await this.prisma.attendanceDay.findUnique({
      where: { employeeId_date: { employeeId, date: previousDate } },
    });
    if (!previous?.checkIn) return null;
    if (previous.checkOut && (!includeCompleted || todayYmdPhnomPenh(previous.checkOut) !== date)) {
      return null;
    }
    const [start, end] = await this.workSchedule(employeeId, previousDate);
    return start && end && end < start ? previous : null;
  }

  private assertCanPunch(payload: JwtPayload) {
    const employeeId = this.requireEmployeeId(payload);
    if (!can(this.toCurrentUser(payload), 'attendance', 'create', { employeeId })) {
      throw new ForbiddenException('Missing permission: attendance:create');
    }
    return employeeId;
  }

  private async checkInStatus(employeeId: string, date: string, checkIn: Date, workStart?: string | null) {
    const [shiftStart] = await this.workSchedule(employeeId, date);
    const start = shiftStart || this.normalizeHm(workStart, '08:00');
    const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
    return minutes(formatTimePhnomPenh(checkIn)) > minutes(start) + 10 ? 'late' : 'present';
  }

  async checkIn(payload: JwtPayload, meta?: Record<string, unknown>, position?: PunchPosition) {
    const employeeId = this.assertCanPunch(payload);
    const now = new Date();
    const date = todayYmdPhnomPenh(now);
    const where = { employeeId_date: { employeeId, date } };
    const existing = await this.prisma.attendanceDay.findUnique({ where });
    if (existing?.checkIn) return { ...this.mapRow(existing), ...await this.punchTiming(existing) };
    if (await this.overnightPunch(employeeId, now)) {
      throw new BadRequestException('Check out of the previous shift before checking in');
    }

    const { settings, offices } = await this.readPunchPolicy();
    const checkInMeta = punchMetadata(settings, offices, meta, position);
    const status = await this.checkInStatus(employeeId, date, now, settings?.workStart);

    const row = await this.prisma.$transaction(async (tx) => {
      await tx.attendanceDay.createMany({
        data: { employeeId, date, status, timezone: PHNOM_PENH_TZ, checkIn: now, checkInMeta },
        skipDuplicates: true,
      });
      await tx.attendanceDay.updateMany({
        where: { employeeId, date, checkIn: null },
        data: { checkIn: now, checkInMeta, status },
      });
      return tx.attendanceDay.findUniqueOrThrow({ where });
    });
    return { ...this.mapRow(row), ...await this.punchTiming(row) };
  }

  async checkOut(payload: JwtPayload, meta?: Record<string, unknown>, position?: PunchPosition) {
    const employeeId = this.assertCanPunch(payload);
    const now = new Date();
    const date = todayYmdPhnomPenh(now);
    const current = await this.prisma.attendanceDay.findUnique({
      where: { employeeId_date: { employeeId, date } },
    });
    const existing = current?.checkIn ? current : await this.overnightPunch(employeeId, now, true);
    if (!existing?.checkIn) {
      throw new BadRequestException('Must check in before check out');
    }
    if (existing.checkOut) return { ...this.mapRow(existing), ...await this.punchTiming(existing) };
    if (now < existing.checkIn) {
      throw new BadRequestException('Check-out must be after check-in');
    }

    const { settings, offices } = await this.readPunchPolicy();
    const checkOutMeta = punchMetadata(settings, offices, meta, position, 'out');
    const hoursWorked = this.calcHours(existing.checkIn, now);
    const overtimeHours = Math.max(0, Math.round((hoursWorked - 8) * 100) / 100);
    await this.prisma.attendanceDay.updateMany({
      where: { id: existing.id, checkIn: existing.checkIn, checkOut: null },
      data: { checkOut: now, checkOutMeta, hoursWorked, overtimeHours },
    });
    const saved = await this.prisma.attendanceDay.findUniqueOrThrow({ where: { id: existing.id } });
    if (!saved.checkOut) {
      throw new BadRequestException('Attendance changed before check-out. Refresh and try again');
    }
    return { ...this.mapRow(saved), ...await this.punchTiming(saved) };
  }

  private scopedAttendanceWhere(user: CurrentUser, employeeId?: string) {
    const requested = employeeId ? { employeeId } : {};
    const scope = getScope(user, 'attendance', 'view');
    if (scope === 'own') return { AND: [requested, { employeeId: user.employeeId }] };
    if (scope === 'team') {
      return {
        AND: [
          requested,
          { OR: [
            { employeeId: { in: [user.employeeId, ...(user.teamIds ?? [])] } },
            { employee: { managerId: user.employeeId } },
          ] },
        ],
      };
    }
    return requested;
  }

  async list(
    payload: JwtPayload,
    query: { from?: string; to?: string; employeeId?: string },
  ) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'attendance', 'view')) {
      return [];
    }
    const where: Prisma.AttendanceDayWhereInput = this.scopedAttendanceWhere(user, query.employeeId);
    const today = todayYmdPhnomPenh();
    const to = query.to && query.to < today ? query.to : today;
    where.date = { gte: query.from, lte: to };
    const days = query.from && query.to
      ? (Date.parse(to) - Date.parse(query.from)) / 86_400_000
      : NaN;
    const fullTeamRange = getScope(user, 'attendance', 'view') === 'team' && days >= 0 && days < 31;
    const rows = await this.prisma.attendanceDay.findMany({
      where,
      orderBy: [{ date: 'desc' }, { employeeId: 'asc' }],
      take: fullTeamRange ? undefined : 200,
      include: {
        employee: { select: { id: true, departmentId: true, managerId: true } },
      },
    });
    const mapped = rows.map((r) => ({
      ...this.mapRow(r),
      departmentId: r.employee.departmentId ?? undefined,
      managerId: r.employee.managerId,
    }));
    const scoped = filterByScope(user, 'attendance', 'view', mapped);
    const scopedIds = new Set(scoped.map(({ id }) => id));
    const timing = await this.timingById(rows.filter(({ id }) => scopedIds.has(id)));
    return scoped.map((row) => ({ ...row, ...timing.get(row.id) }));
  }

  async getOne(id: string, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    const row = await this.prisma.attendanceDay.findUnique({
      where: { id },
      include: {
        employee: { select: { id: true, departmentId: true, managerId: true } },
      },
    });
    if (!row) throw new NotFoundException('Attendance record not found');
    if (
      !can(user, 'attendance', 'view', {
        employeeId: row.employeeId,
        departmentId: row.employee.departmentId ?? undefined,
        managerId: row.employee.managerId,
      })
    ) {
      throw new NotFoundException('Attendance record not found');
    }
    return { ...this.mapRow(row), ...await this.punchTiming(row) };
  }

  private dateOnly(iso: string): Date {
    return new Date(iso.slice(0, 10));
  }

  private ymd(value: Date): string {
    return value.toISOString().slice(0, 10);
  }

  private normalizeHm(value: string | null | undefined, fallback: string): string {
    const match = (value ?? '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*(AM|PM))?$/i);
    if (!match) return fallback;
    const hour = Number(match[1]);
    const meridiem = match[3]?.toUpperCase();
    if (Number(match[2]) > 59 || (meridiem ? hour < 1 || hour > 12 : hour > 23)) return fallback;
    const localHour = meridiem ? hour % 12 + (meridiem === 'PM' ? 12 : 0) : hour;
    return `${String(localHour).padStart(2, '0')}:${match[2]}`;
  }

  async reconcile(
    payload: JwtPayload,
    query: { from?: string; to?: string; employeeId?: string },
  ) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'attendance', 'view')) return { items: [] };
    const where: Prisma.AttendanceDayWhereInput = this.scopedAttendanceWhere(user, query.employeeId);
    const today = todayYmdPhnomPenh();
    const to = query.to && query.to < today ? query.to : today;
    where.date = { gte: query.from, lte: to };
    const rows = await this.prisma.attendanceDay.findMany({
      where,
      orderBy: [{ date: 'desc' }, { employeeId: 'asc' }],
      take: 200,
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            departmentId: true,
            managerId: true,
          },
        },
      },
    });
    const mapped = rows.map((row) => {
      return {
        ...this.mapRow(row),
        employeeName: `${row.employee.firstName} ${row.employee.lastName}`.trim(),
        departmentId: row.employee.departmentId ?? undefined,
        managerId: row.employee.managerId,
        late: row.status === 'late',
      };
    });
    const scoped = filterByScope(user, 'attendance', 'view', mapped);
    const ids = new Set(scoped.map(({ id }) => id));
    const timing = await this.timingById(rows.filter(({ id }) => ids.has(id)));
    return { items: scoped.map((row) => {
      const metrics = timing.get(row.id);
      return { ...row, ...metrics, leftEarly: Boolean(metrics?.earlyCheckOutMinutes) };
    }) };
  }

  async updateReconciliation(id: string, status: 'late' | 'present', payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    const row = await this.prisma.attendanceDay.findUnique({
      where: { id },
      include: { employee: { select: { departmentId: true, managerId: true } } },
    });
    if (!row) throw new NotFoundException('Attendance record not found');
    if (!can(user, 'attendance', 'approve', {
      employeeId: row.employeeId,
      departmentId: row.employee.departmentId ?? undefined,
      managerId: row.employee.managerId,
    })) {
      throw new ForbiddenException('Cannot reconcile this attendance record');
    }
    if (!row.checkIn || !['present', 'late'].includes(row.status)) {
      throw new BadRequestException('Only clocked-in attendance can be reconciled');
    }
    await assertSalaryPeriodOpen(this.prisma, row.date);
    const changed = await this.prisma.attendanceDay.updateMany({
      where: { id, checkIn: row.checkIn, status: row.status },
      data: { status },
    });
    if (!changed.count) throw new ConflictException('Attendance changed. Refresh and try again');
    const updated = await this.prisma.attendanceDay.findUniqueOrThrow({ where: { id } });
    return { ...this.mapRow(updated), ...await this.punchTiming(updated) };
  }

  private mapCorrection(row: {
    id: string;
    employeeId: string;
    date: Date;
    correctCheckIn: string;
    correctCheckOut: string;
    reason: string;
    status: string;
    submittedAt: Date;
    decidedAt: Date | null;
    decidedById: string | null;
    employee?: {
      departmentId: string | null;
      managerId: string | null;
      firstName?: string;
      lastName?: string;
    };
  }) {
    return {
      id: row.id,
      employeeId: row.employeeId,
      employeeName:
        row.employee?.firstName != null
          ? `${row.employee.firstName} ${row.employee.lastName ?? ''}`.trim()
          : undefined,
      date: this.ymd(row.date),
      correctCheckIn: row.correctCheckIn,
      correctCheckOut: row.correctCheckOut,
      reason: row.reason,
      status: row.status,
      submittedAt: row.submittedAt.toISOString(),
      decidedAt: row.decidedAt?.toISOString() ?? null,
      decidedById: row.decidedById,
      departmentId: row.employee?.departmentId ?? undefined,
      managerId: row.employee?.managerId,
    };
  }

  async listCorrections(payload: JwtPayload, status?: string) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'attendance', 'view')) return { items: [] };
    const rows = await this.prisma.attendanceCorrection.findMany({
      where: { ...this.scopedAttendanceWhere(user), status },
      include: {
        employee: {
          select: {
            departmentId: true,
            managerId: true,
            firstName: true,
            lastName: true,
          },
        },
      },
      orderBy: { submittedAt: 'desc' },
      take: 100,
    });
    return {
      items: filterByScope(
        user,
        'attendance',
        'view',
        rows.map((row) => this.mapCorrection(row)),
      ),
    };
  }

  private correctionData(dto: CreateAttendanceCorrectionDto | UpdateAttendanceCorrectionDto) {
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException('A correction reason is required');
    const { date, checkIn, checkOut } = correctionPunches(
      dto.date.slice(0, 10), dto.correctCheckIn, dto.correctCheckOut, dto.checkOutNextDay,
    );
    return {
      date,
      correctCheckIn: checkIn.toISOString(),
      correctCheckOut: checkOut.toISOString(),
      reason,
    };
  }

  private async assertUniqueCorrection(
    tx: Prisma.TransactionClient,
    employeeId: string,
    date: Date,
    excludeId?: string,
  ) {
    // Serialize simultaneous submissions for the same employee before checking for a pending request.
    await tx.$queryRaw`SELECT id FROM "Employee" WHERE id = ${employeeId} FOR NO KEY UPDATE`;
    const existing = await tx.attendanceCorrection.findFirst({
      where: { employeeId, date, status: 'pending', ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { id: true },
    });
    if (existing) throw new ConflictException('A correction is already pending for this date');
  }

  async createCorrection(dto: CreateAttendanceCorrectionDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    const employeeId = dto.employeeId ?? this.requireEmployeeId(payload);
    const emp = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, firstName: true, lastName: true, departmentId: true, managerId: true },
    });
    if (!emp) throw new NotFoundException('Employee not found');
    if (
      !can(user, 'attendance', 'create', {
        employeeId,
        departmentId: emp.departmentId ?? undefined,
        managerId: emp.managerId,
      })
    ) {
      throw new ForbiddenException('Missing permission: attendance:create');
    }
    const data = this.correctionData(dto);
    await assertSalaryPeriodOpen(this.prisma, data.date);
    return this.prisma.$transaction(async (tx) => {
      await this.assertUniqueCorrection(tx, employeeId, data.date);
      const row = await tx.attendanceCorrection.create({
        data: {
          employeeId,
          ...data,
          status: 'pending',
        },
        include: {
          employee: {
            select: {
              departmentId: true,
              managerId: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      });
      await this.approvals.createInTx(tx, {
        type: 'attendance_correction',
        requesterId: employeeId,
        summary: `Attendance correction ${dto.date.slice(0, 10)} for ${emp.firstName} ${emp.lastName}`,
        relatedId: row.id,
        relatedType: 'attendance_correction',
      });
      return this.mapCorrection(row);
    });
  }

  async getCorrection(id: string, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    const row = await this.prisma.attendanceCorrection.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            departmentId: true,
            managerId: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });
    if (!row) throw new NotFoundException('Attendance correction not found');
    const mapped = this.mapCorrection(row);
    const scoped = filterByScope(user, 'attendance', 'view', [mapped]);
    if (!scoped.length) {
      throw new ForbiddenException('Cannot view this correction');
    }
    return mapped;
  }

  async updateCorrection(
    id: string,
    dto: UpdateAttendanceCorrectionDto,
    payload: JwtPayload,
  ) {
    const user = this.toCurrentUser(payload);
    const row = await this.prisma.attendanceCorrection.findUnique({
      where: { id },
      include: {
        employee: { select: { departmentId: true, managerId: true } },
      },
    });
    if (!row) throw new NotFoundException('Attendance correction not found');
    const owner = row.employeeId === payload.employeeId;
    const canEdit = can(user, 'attendance', 'edit', {
      employeeId: row.employeeId,
      departmentId: row.employee.departmentId ?? undefined,
      managerId: row.employee.managerId,
    });
    if (!owner && !canEdit) {
      throw new ForbiddenException('Cannot update this correction');
    }
    if (row.status !== 'pending') {
      throw new BadRequestException('Only pending corrections can be edited');
    }
    const data = this.correctionData(dto);
    await assertSalaryPeriodOpen(this.prisma, data.date);
    return this.prisma.$transaction(async (tx) => {
      await this.assertUniqueCorrection(tx, row.employeeId, data.date, id);
      const changed = await tx.attendanceCorrection.updateMany({
        where: { id, status: 'pending' },
        data,
      });
      if (!changed.count) {
        throw new BadRequestException('Only pending corrections can be edited');
      }
      await tx.approvalRequest.updateMany({
        where: { relatedId: id, type: 'attendance_correction', status: 'pending' },
        data: { summary: `Attendance correction ${this.ymd(data.date)}` },
      });
      return this.mapCorrection(await tx.attendanceCorrection.findUniqueOrThrow({ where: { id } }));
    });
  }

  async applyCorrectionDecision(
    tx: Prisma.TransactionClient,
    id: string,
    decision: 'approved' | 'rejected' | 'returned',
    actorId: string,
    decidedAt: Date,
  ) {
    const changed = await tx.attendanceCorrection.updateMany({
      where: { id, status: 'pending' },
      data: { status: decision, decidedAt, decidedById: actorId },
    });
    if (!changed.count) {
      throw new BadRequestException('Only pending corrections can be decided');
    }
    if (decision !== 'approved') return;

    const correction = await tx.attendanceCorrection.findUniqueOrThrow({ where: { id } });
    const { employeeId } = correction;
    const date = this.ymd(correction.date);
    await assertSalaryPeriodOpen(this.prisma, date);
    const { checkIn, checkOut } = correctionPunches(date, correction.correctCheckIn, correction.correctCheckOut);
    const hoursWorked = this.calcHours(checkIn, checkOut);
    const overtimeHours = Math.max(0, Math.round((hoursWorked - 8) * 100) / 100);
    const settings = await tx.platformSettings.findUnique({ where: { id: 'default' } });
    const status = await this.checkInStatus(employeeId, date, checkIn, settings?.workStart);
    const where = { employeeId_date: { employeeId, date } };
    const previous = await tx.attendanceDay.findUnique({ where });
    const punch = { checkIn, checkOut, hoursWorked, overtimeHours, status };
    await tx.attendanceDay.upsert({
      where,
      create: { employeeId, date, timezone: PHNOM_PENH_TZ, ...punch },
      update: {
        ...punch,
        checkInMeta: previous?.checkIn?.getTime() === checkIn.getTime() ? undefined : Prisma.DbNull,
        checkOutMeta: previous?.checkOut?.getTime() === checkOut.getTime() ? undefined : Prisma.DbNull,
      },
    });
  }

  async deleteCorrection(id: string, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    const row = await this.prisma.attendanceCorrection.findUnique({
      where: { id },
      include: {
        employee: { select: { departmentId: true, managerId: true } },
      },
    });
    if (!row) throw new NotFoundException('Attendance correction not found');
    const owner = row.employeeId === payload.employeeId;
    const canEdit = can(user, 'attendance', 'edit', {
      employeeId: row.employeeId,
      departmentId: row.employee.departmentId ?? undefined,
      managerId: row.employee.managerId,
    });
    if (!owner && !canEdit) {
      throw new ForbiddenException('Cannot delete this correction');
    }
    if (row.status !== 'cancelled' && row.status !== 'rejected') {
      throw new BadRequestException(
        'Only cancelled or rejected corrections can be deleted',
      );
    }
    await this.prisma.attendanceCorrection.delete({ where: { id } });
    return { ok: true };
  }

  async cancelCorrection(id: string, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    const row = await this.prisma.attendanceCorrection.findUnique({
      where: { id },
      include: {
        employee: { select: { departmentId: true, managerId: true } },
      },
    });
    if (!row) throw new NotFoundException('Attendance correction not found');
    const owner = row.employeeId === payload.employeeId;
    const canEdit = can(user, 'attendance', 'edit', {
      employeeId: row.employeeId,
      departmentId: row.employee.departmentId ?? undefined,
      managerId: row.employee.managerId,
    });
    if (!owner && !canEdit) {
      throw new ForbiddenException('Cannot cancel this correction');
    }
    if (row.status !== 'pending') {
      throw new BadRequestException('Only pending corrections can be cancelled');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.attendanceCorrection.update({
        where: { id, status: 'pending' },
        data: { status: 'cancelled' },
        include: {
          employee: {
            select: {
              departmentId: true,
              managerId: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      });
      await tx.approvalRequest.updateMany({
        where: {
          relatedId: id,
          type: 'attendance_correction',
          status: 'pending',
        },
        data: {
          status: 'returned',
          note: 'Cancelled by requester',
          decidedAt: new Date(),
          decidedById: payload.employeeId ?? payload.sub,
        },
      });
      return next;
    });
    return this.mapCorrection(updated);
  }

  private mapSwap(row: {
    id: string;
    periodId: string;
    requesterId: string;
    counterpartId: string;
    requesterDate: Date;
    counterpartDate: Date;
    reason: string;
    status: string;
    submittedAt: Date;
    decidedAt: Date | null;
    decidedById: string | null;
    requester?: {
      firstName: string;
      lastName: string;
      departmentId: string | null;
      managerId: string | null;
    };
    counterpart?: {
      firstName: string;
      lastName: string;
      departmentId: string | null;
      managerId: string | null;
    };
  }) {
    return {
      id: row.id,
      periodId: row.periodId,
      requesterId: row.requesterId,
      employeeId: row.requesterId,
      requesterName: row.requester
        ? `${row.requester.firstName} ${row.requester.lastName}`.trim()
        : undefined,
      counterpartId: row.counterpartId,
      counterpartName: row.counterpart
        ? `${row.counterpart.firstName} ${row.counterpart.lastName}`.trim()
        : undefined,
      requesterDate: this.ymd(row.requesterDate),
      counterpartDate: this.ymd(row.counterpartDate),
      reason: row.reason,
      status: row.status,
      submittedAt: row.submittedAt.toISOString(),
      decidedAt: row.decidedAt?.toISOString() ?? null,
      decidedById: row.decidedById,
      departmentId: row.requester?.departmentId ?? undefined,
      managerId: row.requester?.managerId,
      counterpartDepartmentId: row.counterpart?.departmentId ?? undefined,
      counterpartManagerId: row.counterpart?.managerId,
    };
  }

  async listShiftSwaps(payload: JwtPayload, status?: string) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'attendance', 'view')) return { items: [] };
    const rows = await this.prisma.shiftSwapRequest.findMany({
      where: status ? { status } : undefined,
      include: {
        requester: {
          select: {
            firstName: true,
            lastName: true,
            departmentId: true,
            managerId: true,
          },
        },
        counterpart: {
          select: {
            firstName: true,
            lastName: true,
            departmentId: true,
            managerId: true,
          },
        },
      },
      orderBy: { submittedAt: 'desc' },
      take: 100,
    });
    const mapped = rows.map((row) => this.mapSwap(row));
    const asRequester = filterByScope(user, 'attendance', 'view', mapped);
    const asCounterpart = filterByScope(
      user,
      'attendance',
      'view',
      mapped.map((row) => ({
        ...row,
        employeeId: row.counterpartId,
        departmentId: row.counterpartDepartmentId,
        managerId: row.counterpartManagerId,
      })),
    );
    const ids = new Set(
      [...asRequester, ...asCounterpart].map((row) => row.id),
    );
    return { items: mapped.filter((row) => ids.has(row.id)) };
  }

  async shiftSwapOptions(payload: JwtPayload, periodId?: string): Promise<{
    periodId: string | null;
    dates: string[];
    counterparts: { id: string; name: string; dates: string[] }[];
  }> {
    const requesterId = this.requireEmployeeId(payload);
    const requester = await this.prisma.employee.findUnique({
      where: { id: requesterId }, select: { departmentId: true },
    });
    if (!requester?.departmentId) return { periodId: null, dates: [], counterparts: [] };
    const today = todayYmdPhnomPenh();
    const [off, period] = await Promise.all([
      this.prisma.shiftCode.findMany({ where: { isOff: true }, select: { id: true } }),
      this.prisma.rosterPeriod.findFirst({
        where: {
          id: periodId, status: 'published', endDate: { gte: today },
          entries: { some: { employeeId: requesterId, date: { gte: today } } },
        },
        orderBy: { startDate: 'asc' },
        select: { id: true },
      }),
    ]);
    if (!period) return { periodId: null, dates: [], counterparts: [] };
    const entries = await this.prisma.rosterEntry.findMany({
      where: {
        periodId: period.id,
        date: { gte: today },
        shiftCode: { notIn: ['OFF', 'OFF/0.5', 'PH', ...off.map((item) => item.id)] },
        employee: { departmentId: requester.departmentId, status: { in: ['active', 'probation'] } },
      },
      orderBy: { date: 'asc' },
      select: { employeeId: true, date: true, employee: { select: { firstName: true, lastName: true } } },
    });
    const counterparts = new Map<string, { id: string; name: string; dates: string[] }>();
    const dates: string[] = [];
    for (const entry of entries) {
      if (entry.employeeId === requesterId) {
        dates.push(entry.date);
      } else {
        const candidate = counterparts.get(entry.employeeId) ?? {
          id: entry.employeeId,
          name: `${entry.employee.firstName} ${entry.employee.lastName}`,
          dates: [],
        };
        candidate.dates.push(entry.date);
        counterparts.set(entry.employeeId, candidate);
      }
    }
    return { periodId: period.id, dates, counterparts: [...counterparts.values()] };
  }

  async createShiftSwap(dto: CreateShiftSwapDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    const requesterId = this.requireEmployeeId(payload);
    if (dto.counterpartId === requesterId) {
      throw new BadRequestException('Counterpart must be a different employee');
    }
    if (!can(user, 'attendance', 'create', { employeeId: requesterId })) {
      throw new ForbiddenException('Missing permission: attendance:create');
    }
    const options = await this.shiftSwapOptions(payload, dto.periodId);
    if (
      !dto.reason.trim() ||
      !options.dates.includes(dto.requesterDate) ||
      !options.counterparts.some((candidate) =>
        candidate.id === dto.counterpartId && candidate.dates.includes(dto.counterpartDate))
    ) {
      throw new BadRequestException('Select two eligible shifts in the published roster and enter a reason');
    }
    const [period, counterpart] = await Promise.all([
      this.prisma.rosterPeriod.findUnique({ where: { id: dto.periodId } }),
      this.prisma.employee.findUnique({
        where: { id: dto.counterpartId },
        select: { id: true, firstName: true, lastName: true },
      }),
    ]);
    if (!period) throw new NotFoundException('Roster period not found');
    if (!counterpart) throw new NotFoundException('Counterpart not found');
    const requester = await this.prisma.employee.findUnique({
      where: { id: requesterId },
      select: { firstName: true, lastName: true },
    });
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Employee" WHERE id = ${requesterId} FOR NO KEY UPDATE`;
      const pending = await tx.shiftSwapRequest.findFirst({
        where: { requesterId, periodId: dto.periodId, requesterDate: this.dateOnly(dto.requesterDate), status: 'pending' },
      });
      if (pending) throw new ConflictException('A swap request is already pending for this shift');
      const row = await tx.shiftSwapRequest.create({
        data: {
          periodId: dto.periodId,
          requesterId,
          counterpartId: dto.counterpartId,
          requesterDate: this.dateOnly(dto.requesterDate),
          counterpartDate: this.dateOnly(dto.counterpartDate),
          reason: dto.reason,
          status: 'pending',
        },
        include: {
          requester: {
            select: {
              firstName: true,
              lastName: true,
              departmentId: true,
              managerId: true,
            },
          },
          counterpart: {
            select: {
              firstName: true,
              lastName: true,
              departmentId: true,
              managerId: true,
            },
          },
        },
      });
      await this.approvals.createInTx(tx, {
        type: 'shift_swap',
        requesterId,
        summary: `Shift swap ${requester?.firstName ?? ''} ↔ ${counterpart.firstName}`.trim(),
        relatedId: row.id,
        relatedType: 'shift_swap',
      });
      return this.mapSwap(row);
    });
  }

  async applyShiftSwapDecision(
    tx: Prisma.TransactionClient,
    id: string,
    decision: 'approved' | 'rejected' | 'returned',
    payload: JwtPayload,
    decidedAt: Date,
  ) {
    const claimed = await tx.shiftSwapRequest.updateMany({
      where: { id, status: 'pending' },
      data: {
        status: decision,
        decidedAt,
        decidedById: payload.employeeId ?? payload.sub,
      },
    });
    if (!claimed.count) throw new ConflictException('This swap is no longer pending');
    if (decision !== 'approved') return;

    const swap = await tx.shiftSwapRequest.findUniqueOrThrow({
      where: { id },
      include: {
        period: { select: { status: true } },
        requester: { select: { managerId: true, departmentId: true } },
        counterpart: { select: { managerId: true, departmentId: true } },
      },
    });
    const user = this.toCurrentUser(payload);
    if (
      !can(user, 'roster', 'edit', { employeeId: swap.requesterId, managerId: swap.requester.managerId }) ||
      !can(user, 'roster', 'edit', { employeeId: swap.counterpartId, managerId: swap.counterpart.managerId })
    ) {
      throw new ForbiddenException('Both shifts must be within your roster edit scope');
    }
    if (swap.period.status !== 'published' || swap.requester.departmentId !== swap.counterpart.departmentId) {
      throw new ConflictException('The employees must still share a published roster');
    }
    const requesterDate = this.ymd(swap.requesterDate);
    const counterpartDate = this.ymd(swap.counterpartDate);
    if (requesterDate < todayYmdPhnomPenh() || counterpartDate < todayYmdPhnomPenh()) {
      throw new BadRequestException('Past shifts cannot be swapped');
    }
    const entries = await tx.rosterEntry.findMany({
      where: { periodId: swap.periodId, OR: [
        { employeeId: swap.requesterId, date: requesterDate },
        { employeeId: swap.counterpartId, date: counterpartDate },
      ] },
      orderBy: { id: 'asc' },
    });
    if (entries.length !== 2) throw new ConflictException('A roster assignment changed before approval');
    const [first, second] = entries;
    const off = await tx.shiftCode.findFirst({
      where: { id: { in: [first.shiftCode, second.shiftCode] }, isOff: true },
    });
    if (off || entries.some((entry) => ['OFF', 'OFF/0.5', 'PH'].includes(entry.shiftCode))) {
      throw new ConflictException('Both roster entries must still be work shifts');
    }
    for (const [entry, replacement] of [[first, second], [second, first]]) {
      const changed = await tx.rosterEntry.updateMany({
        where: { id: entry.id, shiftCode: entry.shiftCode },
        data: { shiftCode: replacement.shiftCode },
      });
      if (!changed.count) throw new ConflictException('A roster assignment changed before approval');
    }
  }

  async cancelShiftSwap(id: string, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    const row = await this.prisma.shiftSwapRequest.findUnique({
      where: { id },
      include: {
        requester: { select: { departmentId: true, managerId: true } },
      },
    });
    if (!row) throw new NotFoundException('Shift swap not found');
    const owner = row.requesterId === payload.employeeId;
    const canEdit = can(user, 'attendance', 'edit', {
      employeeId: row.requesterId,
      departmentId: row.requester.departmentId ?? undefined,
      managerId: row.requester.managerId,
    });
    if (!owner && !canEdit) {
      throw new ForbiddenException('Cannot cancel this shift swap');
    }
    if (row.status !== 'pending') {
      throw new BadRequestException('Only pending shift swaps can be cancelled');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.shiftSwapRequest.update({
        where: { id, status: 'pending' },
        data: { status: 'cancelled' },
        include: {
          requester: {
            select: {
              firstName: true,
              lastName: true,
              departmentId: true,
              managerId: true,
            },
          },
          counterpart: {
            select: {
              firstName: true,
              lastName: true,
              departmentId: true,
              managerId: true,
            },
          },
        },
      });
      await tx.approvalRequest.updateMany({
        where: { relatedId: id, type: 'shift_swap', status: 'pending' },
        data: {
          status: 'returned',
          note: 'Cancelled by requester',
          decidedAt: new Date(),
          decidedById: payload.employeeId ?? payload.sub,
        },
      });
      return next;
    });
    return this.mapSwap(updated);
  }
}
