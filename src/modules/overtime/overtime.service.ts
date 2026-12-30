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
import { todayYmdPhnomPenh } from '../../common/time/phnom-penh';
import { ApprovalsService } from '../approvals/approvals.service';
import { assertSalaryPeriodOpen } from '../../common/payroll-lock';
import { CreateOvertimeDto, OvertimeListQueryDto } from './dto/overtime.dto';

@Injectable()
export class OvertimeService {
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

  private map(row: {
    id: string;
    employeeId: string;
    date: string;
    hours: Prisma.Decimal;
    reason: string;
    status: string;
    otType: string | null;
    category: string | null;
    hoursToPay: Prisma.Decimal | null;
    includeInPayroll: boolean;
    startAt: Date | null;
    endAt: Date | null;
    approverId: string | null;
    approvedAt: Date | null;
    approvalId: string | null;
    rejectComment: string | null;
    submittedAt: Date;
    createdById: string | null;
  }) {
    return {
      id: row.id,
      employeeId: row.employeeId,
      date: row.date,
      hours: Number(row.hours),
      reason: row.reason,
      status: row.status,
      otType: row.otType ?? undefined,
      category: row.category ?? undefined,
      hoursToPay: row.hoursToPay != null ? Number(row.hoursToPay) : undefined,
      includeInPayroll: row.includeInPayroll,
      startAt: row.startAt?.toISOString(),
      endAt: row.endAt?.toISOString(),
      approverId: row.approverId ?? undefined,
      approvedAt: row.approvedAt?.toISOString(),
      approvalId: row.approvalId ?? undefined,
      rejectComment: row.rejectComment ?? undefined,
      submittedAt: row.submittedAt.toISOString(),
      createdById: row.createdById ?? undefined,
    };
  }

  async list(payload: JwtPayload, query: OvertimeListQueryDto) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'overtime', 'view')) return { items: [] };
    const where: Prisma.OvertimeRequestWhereInput = {};
    const scope = getScope(user, 'overtime', 'view');
    if (scope === 'own') {
      if (query.employeeId && query.employeeId !== user.employeeId) return { items: [] };
      where.employeeId = user.employeeId;
    } else if (scope === 'team') {
      where.AND = [
        query.employeeId ? { employeeId: query.employeeId } : {},
        {
          OR: [
            { employeeId: { in: [user.employeeId, ...(user.teamIds ?? [])] } },
            { employee: { managerId: user.employeeId } },
          ],
        },
      ];
    } else if (query.employeeId) {
      where.employeeId = query.employeeId;
    }
    if (query.status) where.status = query.status;
    const rows = await this.prisma.overtimeRequest.findMany({
      where,
      include: { employee: { select: { departmentId: true, managerId: true } } },
      orderBy: { submittedAt: 'desc' },
      take: 200,
    });
    return {
      items: filterByScope(
        user,
        'overtime',
        'view',
        rows.map((r) => ({ ...this.map(r), departmentId: r.employee.departmentId ?? undefined, managerId: r.employee.managerId })),
      ),
    };
  }

  async getOne(id: string, payload: JwtPayload) {
    const row = await this.prisma.overtimeRequest.findUnique({
      where: { id },
      include: { employee: { select: { departmentId: true, managerId: true } } },
    });
    if (!row || !can(this.toCurrentUser(payload), 'overtime', 'view', {
      employeeId: row.employeeId,
      departmentId: row.employee.departmentId ?? undefined,
      managerId: row.employee.managerId,
    })) {
      throw new NotFoundException('Overtime request not found');
    }
    return this.map(row);
  }

  async create(dto: CreateOvertimeDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'overtime', 'create')) {
      throw new ForbiddenException('Missing permission: overtime:create');
    }
    const employeeId = dto.employeeId ?? payload.employeeId;
    if (!employeeId) throw new BadRequestException('employeeId required');
    if (
      dto.employeeId &&
      dto.employeeId !== payload.employeeId &&
      !can(user, 'overtime', 'create', { employeeId: dto.employeeId })
    ) {
      throw new ForbiddenException('Cannot create OT for this employee');
    }

    const date = new Date(dto.date + 'T00:00:00Z');
    const reason = dto.reason.trim();
    if (!reason || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== dto.date) {
      throw new BadRequestException('A valid overtime date and reason are required');
    }
    await assertSalaryPeriodOpen(this.prisma, dto.date);
    const startAt = dto.startAt ? new Date(dto.startAt) : null;
    const endAt = dto.endAt ? new Date(dto.endAt) : null;
    if (Boolean(startAt) !== Boolean(endAt) || (startAt && endAt && (
      !Number.isFinite(startAt.getTime()) || !Number.isFinite(endAt.getTime()) ||
      todayYmdPhnomPenh(startAt) !== dto.date ||
      Math.round((endAt.getTime() - startAt.getTime()) / 36_000) / 100 !== dto.hours
    ))) {
      throw new BadRequestException('Overtime hours must match the Phnom Penh start and end times');
    }
    const canSetPay = can(user, 'payroll', 'edit', { employeeId });
    const hoursToPay = canSetPay ? dto.hoursToPay ?? dto.hours : dto.hours;
    if (hoursToPay < 0 || hoursToPay > dto.hours) {
      throw new BadRequestException('Payable hours must be within the requested overtime hours');
    }

    return this.prisma.$transaction(async (tx) => {
      const target = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Employee" WHERE id = ${employeeId} FOR NO KEY UPDATE
      `;
      if (!target.length) throw new NotFoundException('Employee not found');
      const startDate = startAt ? todayYmdPhnomPenh(new Date(startAt.getTime() - 86_400_000)) : dto.date;
      const endDate = endAt ? todayYmdPhnomPenh(endAt) : dto.date;
      const existing = await tx.overtimeRequest.findMany({
        where: {
          employeeId, status: { in: ['pending', 'pending_manager', 'pending_super_admin', 'approved'] },
          date: { gte: startDate, lte: endDate },
        },
        select: { startAt: true, endAt: true, date: true },
      });
      if (existing.some((row) =>
        startAt && endAt && row.startAt && row.endAt
          ? row.startAt < endAt && row.endAt > startAt
          : row.date >= dto.date && row.date <= endDate,
      )) {
        throw new ConflictException('Overtime overlaps an existing request');
      }
      const row = await tx.overtimeRequest.create({
        data: {
          employeeId,
          date: dto.date,
          hours: dto.hours,
          reason,
          startAt,
          endAt,
          otType: dto.otType,
          category: dto.category,
          hoursToPay,
          includeInPayroll: canSetPay ? dto.includeInPayroll ?? true : true,
          status: 'pending',
          createdById: payload.employeeId ?? payload.sub,
        },
      });
      const approval = await this.approvals.createInTx(tx, {
        type: 'overtime',
        requesterId: employeeId,
        summary: `OT ${dto.hours}h on ${dto.date}`,
        relatedId: row.id,
        relatedType: 'overtime',
      });
      const updated = await tx.overtimeRequest.update({
        where: { id: row.id },
        data: { approvalId: approval.id },
      });
      return this.map(updated);
    });
  }

  async cancel(id: string, payload: JwtPayload) {
    const row = await this.prisma.overtimeRequest.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Overtime request not found');
    const user = this.toCurrentUser(payload);
    const isOwner = row.employeeId === payload.employeeId;
    if (!isOwner &&
      !can(user, 'overtime', 'approve', { employeeId: row.employeeId })) {
      throw new ForbiddenException('Cannot cancel this request');
    }
    if (row.status !== 'pending') {
      throw new BadRequestException(`Cannot cancel ${row.status} request`);
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.overtimeRequest.update({
        where: { id, status: 'pending' },
        data: { status: 'cancelled' },
      });
      if (row.approvalId) {
        await tx.approvalRequest.updateMany({
          where: { id: row.approvalId, status: 'pending' },
          data: { status: 'returned', note: 'Cancelled by requester' },
        });
      }
      return this.map(updated);
    });
  }

  async applyApprovalDecision(
    tx: Prisma.TransactionClient,
    id: string,
    status: 'approved' | 'rejected' | 'returned',
    actorId: string,
    note?: string,
  ) {
    const changed = await tx.overtimeRequest.updateMany({
      where: { id, status: 'pending' },
      data: {
        status: status === 'returned' ? 'cancelled' : status,
        approverId: actorId,
        approvedAt: status === 'approved' ? new Date() : undefined,
        rejectComment: status === 'approved' ? undefined : note,
      },
    });
    if (!changed.count) throw new ConflictException('This overtime request is no longer pending');
  }
}
