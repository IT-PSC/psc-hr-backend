import { NotificationsService } from '../notifications/notifications.service';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { can, getScope } from '../../common/roles/can';
import type { CurrentUser, JwtPayload } from '../../common/roles/types';
import {
  CreateRosterPeriodDto,
  UpsertRosterCellsDto,
  UpsertShiftCodeDto,
} from './dto/roster.dto';

@Injectable()
export class RosterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private toCurrentUser(payload: JwtPayload): CurrentUser {
    return {
      employeeId: payload.employeeId ?? '',
      roles: payload.roles ?? [],
      departmentId: payload.departmentId,
      teamIds: payload.teamIds,
    };
  }

  /** Roster rows the viewer may read; undefined = all. */
  private entryScope(user: CurrentUser) {
    const scope = getScope(user, 'roster', 'view');
    if (scope === 'own') return { employeeId: user.employeeId };
    if (scope === 'team') {
      return { employeeId: { in: [user.employeeId, ...(user.teamIds ?? [])] } };
    }
    return undefined;
  }

  async listPeriods(payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'roster', 'view')) return { items: [] };
    const entries = this.entryScope(user);
    const rows = await this.prisma.rosterPeriod.findMany({
      where: {
        ...(entries && !can(user, 'roster', 'edit') ? { entries: { some: entries } } : {}),
        ...(getScope(user, 'roster', 'view') === 'own' && !can(user, 'roster', 'edit')
          ? { status: 'published' }
          : {}),
      },
      orderBy: { startDate: 'desc' },
      take: 50,
      include: { _count: { select: { entries: { where: entries } } } },
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        title: r.title,
        titleKm: r.titleKm,
        startDate: r.startDate,
        endDate: r.endDate,
        departmentId: r.departmentId,
        status: r.status,
        entryCount: r._count.entries,
      })),
    };
  }

  async getPeriod(id: string, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'roster', 'view')) {
      throw new ForbiddenException('Missing permission: roster:view');
    }
    const entries = this.entryScope(user);
    const row = await this.prisma.rosterPeriod.findUnique({
      where: { id },
      include: { entries: { where: entries } },
    });
    const canEdit = can(user, 'roster', 'edit');
    const publishedOnly = getScope(user, 'roster', 'view') === 'own' && !canEdit;
    if (!row || (publishedOnly && row.status !== 'published') ||
        (entries && !row.entries.length && !canEdit)) {
      throw new NotFoundException('Roster period not found');
    }
    return {
      id: row.id,
      title: row.title,
      titleKm: row.titleKm,
      startDate: row.startDate,
      endDate: row.endDate,
      departmentId: row.departmentId,
      status: row.status,
      entries: row.entries.map((e) => ({
        id: e.id,
        periodId: e.periodId,
        employeeId: e.employeeId,
        date: e.date,
        shiftCode: e.shiftCode,
      })),
    };
  }

  async createPeriod(dto: CreateRosterPeriodDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'roster', 'create') && !can(user, 'roster', 'edit')) {
      throw new ForbiddenException('Missing permission: roster:create');
    }
    const row = await this.prisma.rosterPeriod.create({
      data: {
        title: dto.title,
        titleKm: dto.titleKm,
        startDate: dto.startDate,
        endDate: dto.endDate,
        departmentId: dto.departmentId,
        status: 'draft',
      },
    });
    return {
      id: row.id,
      title: row.title,
      startDate: row.startDate,
      endDate: row.endDate,
      departmentId: row.departmentId,
      status: row.status,
    };
  }

  async publish(id: string, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (getScope(user, 'roster', 'edit') !== 'company') {
      throw new ForbiddenException('Company-wide roster edit access is required to publish');
    }
    const row = await this.prisma.rosterPeriod.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Roster period not found');
    const updated = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.rosterPeriod.update({
        where: { id },
        data: { status: 'published' },
      });
      if (row.status !== 'published') {
        const entries = await tx.rosterEntry.findMany({ where: { periodId: id }, select: { employeeId: true }, distinct: ['employeeId'] });
        await this.notifications.recordForEmployees(tx, entries.map(({ employeeId }) => employeeId), payload.sub, {
          title: 'Roster published',
          message: updated.title,
          link: '/roster',
          dedupKey: `roster-published:${id}`,
        });
      }
      return updated;
    });
    return { id: updated.id, status: updated.status };
  }

  async upsertCells(
    periodId: string,
    dto: UpsertRosterCellsDto,
    payload: JwtPayload,
  ) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'roster', 'edit')) {
      throw new ForbiddenException('Missing permission: roster:edit');
    }
    const scope = getScope(user, 'roster', 'edit');
    return this.prisma.$transaction(async (tx) => {
      const [period] = await tx.$queryRaw<{
        status: string;
        startDate: string;
        endDate: string;
        departmentId: string | null;
      }[]>`
        SELECT "status", "startDate", "endDate", "departmentId"
        FROM "RosterPeriod" WHERE "id" = ${periodId} FOR UPDATE
      `;
      if (!period) throw new NotFoundException('Roster period not found');
      if (period.status === 'published' && scope !== 'company') {
        throw new ForbiddenException('Company-wide roster edit access is required for published rosters');
      }
      if (!dto.cells.length) return { upserted: 0 };
      if (dto.cells.some((cell) => !can(user, 'roster', 'edit', { employeeId: cell.employeeId }))) {
        throw new ForbiddenException('Roster includes employees outside your team');
      }
      if (dto.cells.some((cell) => {
        const date = new Date(cell.date);
        return !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== cell.date ||
          cell.date < period.startDate || cell.date > period.endDate;
      })) {
        throw new BadRequestException('Roster cell dates must be within the roster period');
      }
      if (period.departmentId && scope === 'team') {
        const employeeIds = [...new Set(dto.cells.map((cell) => cell.employeeId))];
        const eligibleCount = await tx.employee.count({
          where: { id: { in: employeeIds }, departmentId: period.departmentId },
        });
        if (eligibleCount !== employeeIds.length) {
          throw new ForbiddenException('Roster includes employees outside the period department');
        }
      }
      for (const { employeeId, date, shiftCode } of dto.cells) {
        await tx.rosterEntry.upsert({
          where: { periodId_employeeId_date: { periodId, employeeId, date } },
          create: { periodId, employeeId, date, shiftCode },
          update: { shiftCode },
        });
      }
      return { upserted: dto.cells.length };
    });
  }

  async listShiftCodes() {
    const rows = await this.prisma.shiftCode.findMany({ orderBy: { id: 'asc' } });
    return {
      items: rows.map((r) => ({
        code: r.id,
        id: r.id,
        label: r.label,
        labelKm: r.labelKm,
        timeRange: r.timeRange,
        color: r.color,
        dayValue: Number(r.dayValue),
        isOff: r.isOff,
      })),
    };
  }

  async upsertShiftCode(dto: UpsertShiftCodeDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'roster', 'edit') && !can(user, 'roster', 'create')) {
      throw new ForbiddenException('Missing permission: roster:edit');
    }
    const row = await this.prisma.shiftCode.upsert({
      where: { id: dto.id },
      create: {
        id: dto.id,
        label: dto.label,
        labelKm: dto.labelKm,
        timeRange: dto.timeRange,
        color: dto.color,
        dayValue: dto.dayValue ?? 1,
        isOff: dto.isOff ?? false,
      },
      update: {
        label: dto.label,
        labelKm: dto.labelKm,
        timeRange: dto.timeRange,
        color: dto.color,
        dayValue: dto.dayValue,
        isOff: dto.isOff,
      },
    });
    return {
      id: row.id,
      code: row.id,
      label: row.label,
      isOff: row.isOff,
      dayValue: Number(row.dayValue),
    };
  }
}
