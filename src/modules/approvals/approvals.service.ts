import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { can, getScope, isFinanceApproverOnly } from '../../common/roles/can';
import type { CurrentUser, JwtPayload } from '../../common/roles/types';
import { TimeService } from '../time/time.service';
import { LeaveService } from '../leave/leave.service';
import { LifecycleService } from '../lifecycle/lifecycle.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OvertimeService } from '../overtime/overtime.service';
import { TimesheetService } from '../timesheet/timesheet.service';
import { WorkplaceService } from '../workplace/workplace.service';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'returned';

const FINANCE_APPROVAL_TYPES = new Set(['payroll', 'expense']);

@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => LeaveService))
    private readonly leave: LeaveService,
    @Inject(forwardRef(() => TimeService))
    private readonly time: TimeService,
    @Inject(forwardRef(() => OvertimeService))
    private readonly overtime: OvertimeService,
    @Inject(forwardRef(() => TimesheetService))
    private readonly timesheets: TimesheetService,
    @Inject(forwardRef(() => LifecycleService))
    private readonly lifecycle: LifecycleService,
    @Inject(forwardRef(() => WorkplaceService))
    private readonly workplace: WorkplaceService,
    @Inject(forwardRef(() => NotificationsService))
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

  private map(row: {
    id: string;
    type: string;
    status: string;
    requesterId: string;
    summary: string | null;
    note: string | null;
    relatedId: string | null;
    relatedType: string | null;
    decidedAt: Date | null;
    decidedById: string | null;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      type: row.type,
      status: row.status,
      requesterId: row.requesterId,
      summary: row.summary ?? undefined,
      note: row.note ?? undefined,
      relatedId: row.relatedId ?? undefined,
      relatedType: row.relatedType ?? undefined,
      decidedAt: row.decidedAt?.toISOString() ?? undefined,
      decidedById: row.decidedById ?? undefined,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async list(payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    const scope = getScope(user, 'approvals', 'view');
    if (!scope) return { items: [] };

    const requesterIds = scope === 'own'
      ? [user.employeeId]
      : scope === 'team'
        ? [user.employeeId, ...(user.teamIds ?? [])]
        : undefined;
    const rows = await this.prisma.approvalRequest.findMany({
      where: {
        requesterId: requesterIds ? { in: requesterIds } : undefined,
        OR: isFinanceApproverOnly(user)
          ? [{ type: { in: [...FINANCE_APPROVAL_TYPES] } }, { requesterId: user.employeeId }]
          : undefined,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    return { items: rows.map((row) => ({ ...this.map(row), employeeId: row.requesterId })) };
  }

  async submit(
    payload: JwtPayload,
    input: { type: string; summary?: string; relatedId?: string },
  ) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'approvals', 'create')) {
      throw new ForbiddenException('Missing permission: approvals:create');
    }
    const requesterId = payload.employeeId ?? payload.sub;
    const row = await this.prisma.$transaction((tx) => this.createInTx(tx, {
      ...input,
      requesterId,
      relatedType: input.relatedId ? input.type : undefined,
    }));
    return this.map(row);
  }

  /** Record the inbox item and push intent in the same transaction as the request. */
  async createInTx(
    tx: Prisma.TransactionClient,
    input: {
      type: string;
      requesterId: string;
      summary?: string;
      relatedId?: string;
      relatedType?: string;
    },
  ) {
    const row = await tx.approvalRequest.create({
      data: {
        type: input.type,
        requesterId: input.requesterId,
        summary: input.summary,
        relatedId: input.relatedId,
        relatedType: input.relatedType,
        status: 'pending',
      },
    });
    const swap = row.type === 'shift_swap' && row.relatedId
      ? await tx.shiftSwapRequest.findUnique({ where: { id: row.relatedId }, select: { counterpartId: true } })
      : null;
    await this.notifications.recordForAudience(tx, 'approvals', '', {
      title: 'Approval requested',
      titleKm: 'មានសំណើសុំការអនុម័ត',
      message: 'Open Approvals to review the request.',
      messageKm: 'សូមបើកការអនុម័តដើម្បីពិនិត្យសំណើ។',
      link: '/approvals',
    }, { reviewerFor: row.requesterId, approvalType: row.type, counterpartId: swap?.counterpartId });
    return row;
  }

  async approve(id: string, payload: JwtPayload, note?: string) {
    return this.decide(id, payload, 'approved', note);
  }

  async reject(id: string, payload: JwtPayload, note?: string) {
    return this.decide(id, payload, 'rejected', note);
  }

  async returnForEdit(id: string, payload: JwtPayload, note?: string) {
    return this.decide(id, payload, 'returned', note);
  }

  /** Row-level rule: whose request, and which types, this approver may decide. */
  private assertCanDecide(
    user: CurrentUser,
    payload: JwtPayload,
    row: { type: string; requesterId: string },
  ) {
    if (!can(user, 'approvals', 'approve', { employeeId: row.requesterId })) {
      throw new ForbiddenException('This request is outside your team');
    }
    if (
      row.requesterId === payload.employeeId ||
      row.requesterId === payload.sub
    ) {
      throw new ForbiddenException('You cannot decide your own request');
    }
    if (isFinanceApproverOnly(user) && !FINANCE_APPROVAL_TYPES.has(row.type)) {
      throw new ForbiddenException(
        'Finance can only decide payroll and expense requests',
      );
    }
  }

  private async decide(
    id: string,
    payload: JwtPayload,
    status: ApprovalStatus,
    note?: string,
  ) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'approvals', 'approve')) {
      throw new ForbiddenException('Missing permission: approvals:approve');
    }
    const row = await this.prisma.approvalRequest.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Approval not found');
    this.assertCanDecide(user, payload, row);
    if (row.status !== 'pending') {
      throw new BadRequestException(`Approval already ${row.status}`);
    }

    const actorId = payload.employeeId ?? payload.sub;

    const decision = {
      status,
      note,
      decidedAt: new Date(),
      decidedById: actorId,
    };
    const relatedId = row.relatedId;
    const atomicDecision = relatedId && status !== 'pending' &&
      (row.type === 'leave' || row.type === 'attendance_correction' || row.type === 'timesheet' || row.type === 'overtime' || row.type === 'shift_swap')
      ? await this.prisma.$transaction(async (tx) => {
          if (row.type === 'leave') {
            await this.leave.applyApprovalDecision(tx, relatedId, status, actorId, note);
          } else if (row.type === 'timesheet') {
            await this.timesheets.applyApprovalDecision(tx, row.id, status, payload, decision.decidedAt, note);
          } else if (row.type === 'overtime') {
            await this.overtime.applyApprovalDecision(tx, relatedId, status, actorId, note);
          } else if (row.type === 'shift_swap') {
            await this.time.applyShiftSwapDecision(tx, relatedId, status, payload, decision.decidedAt);
            if (status === 'approved') {
              const swap = await tx.shiftSwapRequest.findUniqueOrThrow({ where: { id: relatedId }, select: { counterpartId: true } });
              await this.notifications.recordForEmployees(tx, [swap.counterpartId], payload.sub, {
                title: 'Shift swap approved',
                message: 'Open Roster to review your updated shift.',
                link: '/roster',
              });
            }
          } else {
            await this.time.applyCorrectionDecision(tx, relatedId, status, actorId, decision.decidedAt);
          }
          return tx.approvalRequest.update({
            where: { id, status: 'pending' },
            data: decision,
          });
        }, row.type === 'timesheet' ? { isolationLevel: Prisma.TransactionIsolationLevel.Serializable } : undefined)
          .catch((error: unknown) => {
            if (row.type === 'timesheet' && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
              throw new ConflictException('Timesheet changed during review. Refresh and try again');
            }
            throw error;
          })
      : null;

    if (
      row.type === 'resignation' &&
      row.relatedId &&
      (status === 'approved' || status === 'rejected')
    ) {
      await this.lifecycle.applyApprovalDecision(
        row.relatedId,
        status,
        actorId,
        note,
      );
    }

    if (row.type === 'resignation' && row.relatedId && status === 'returned') {
      await this.prisma.resignationRequest.updateMany({
        where: { id: row.relatedId, status: 'pending' },
        data: { status: 'cancelled', rejectComment: note ?? 'Returned' },
      });
    }

    if (
      (row.type === 'letter_request' || row.type === 'letter') &&
      row.relatedId &&
      (status === 'approved' || status === 'rejected')
    ) {
      await this.workplace.applyLetterApprovalDecision(
        row.relatedId,
        status,
        actorId,
      );
    }

    if (
      (row.type === 'letter_request' || row.type === 'letter') &&
      row.relatedId &&
      status === 'returned'
    ) {
      await this.prisma.letterRequest.updateMany({
        where: { id: row.relatedId, status: 'pending' },
        data: { status: 'cancelled' },
      });
    }

    await this.applyP11Decision(row, status, actorId);
    if (row.type === 'expense') {
      await this.applyExpenseDecision(row.relatedId, status, actorId, note);
    }

    const updated = atomicDecision ?? await this.prisma.approvalRequest.update({
      where: { id },
      data: decision,
    });

    const statusLabel =
      status === 'approved'
        ? 'approved'
        : status === 'rejected'
          ? 'rejected'
          : 'returned';
    await this.notifications.notifyEmployee(row.requesterId, {
      title: `Approval ${statusLabel}`,
      titleKm:
        status === 'approved'
          ? 'ការអនុម័តបានអនុម័ត'
          : status === 'rejected'
            ? 'ការអនុម័តត្រូវបានបដិសេធ'
            : 'ការអនុម័តត្រូវបានត្រឡប់',
      message: row.summary
        ? `${row.summary} was ${statusLabel}.`
        : `Your ${row.type} request was ${statusLabel}.`,
      messageKm: row.summary
        ? `${row.summary} ត្រូវបាន${statusLabel}.`
        : `សំណើ ${row.type} របស់អ្នកត្រូវបាន${statusLabel}.`,
      type: status === 'approved' ? 'success' : 'warning',
      link: '/my-requests',
      approvalRequestId: row.id,
    });

    return this.map(updated);
  }

  private async applyP11Decision(
    row: { type: string; relatedId: string | null },
    status: ApprovalStatus,
    actorId: string,
  ) {
    if (!row.relatedId) return;
    const id = row.relatedId;
    const decidedAt = new Date();
    if (row.type === 'profile_change') {
      await this.applyProfileChange(id, status, actorId, decidedAt);
    } else if (row.type === 'org_change') {
      await this.applyOrgChange(id, status, actorId, decidedAt);
    } else if (row.type === 'staffing') {
      await this.applyStatusOnly(
        'staffingRequest',
        id,
        status,
        actorId,
        decidedAt,
      );
    }
  }

  private async applyStatusOnly(
    model: 'staffingRequest',
    id: string,
    status: ApprovalStatus,
    actorId: string,
    decidedAt: Date,
  ) {
    const delegate = this.prisma[model] as unknown as {
      findUnique: (args: { where: { id: string } }) => Promise<{ status: string } | null>;
      update: (args: {
        where: { id: string };
        data: { status: string; decidedAt: Date; decidedById: string };
      }) => Promise<unknown>;
    };
    const current = await delegate.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Request not found');
    if (current.status !== 'pending') {
      throw new BadRequestException(`Request already ${current.status}`);
    }
    const next =
      status === 'approved' ? 'approved' : status === 'rejected' ? 'rejected' : 'returned';
    await delegate.update({
      where: { id },
      data: { status: next, decidedAt, decidedById: actorId },
    });
  }

  private async applyProfileChange(
    id: string,
    status: ApprovalStatus,
    actorId: string,
    decidedAt: Date,
  ) {
    const request = await this.prisma.profileChangeRequest.findUnique({
      where: { id },
    });
    if (!request) throw new NotFoundException('Profile change not found');
    if (request.status !== 'pending') {
      throw new BadRequestException(`Profile change already ${request.status}`);
    }
    if (status !== 'approved') {
      await this.prisma.profileChangeRequest.update({
        where: { id },
        data: { status, decidedAt, decidedById: actorId },
      });
      return;
    }
    const fields =
      request.fields && typeof request.fields === 'object' && !Array.isArray(request.fields)
        ? (request.fields as Record<string, unknown>)
        : {};
    const allowed = [
      'bankAccount',
      'bankName',
      'address',
      'idNumber',
      'phone',
      'gender',
      'nationality',
      'nssfNumber',
      'firstName',
      'lastName',
      'email',
      'avatarUrl',
      'avatarColor',
    ] as const;
    const data: Prisma.EmployeeUpdateInput = {};
    for (const key of allowed) {
      if (fields[key] != null && fields[key] !== '') {
        data[key] = String(fields[key]);
      }
    }
    if (typeof fields.dateOfBirth === 'string' && fields.dateOfBirth) {
      data.dateOfBirth = new Date(fields.dateOfBirth.slice(0, 10));
    }
    const emergencyKeys = Object.keys(fields).filter((key) =>
      key.startsWith('emergency'),
    );
    if (emergencyKeys.length > 0) {
      const employee = await this.prisma.employee.findUnique({
        where: { id: request.employeeId },
        select: { emergencyContact: true },
      });
      const current =
        employee?.emergencyContact &&
        typeof employee.emergencyContact === 'object' &&
        !Array.isArray(employee.emergencyContact)
          ? { ...(employee.emergencyContact as Record<string, unknown>) }
          : {};
      for (const key of emergencyKeys) {
        const value = fields[key];
        if (
          key === 'emergencyContact' &&
          value &&
          typeof value === 'object' &&
          !Array.isArray(value)
        ) {
          Object.assign(current, value);
        } else {
          current[key] = value;
        }
      }
      data.emergencyContact = current as Prisma.InputJsonValue;
    }
    await this.prisma.$transaction(async (tx) => {
      if (Object.keys(data).length > 0) {
        await tx.employee.update({
          where: { id: request.employeeId },
          data,
        });
      }
      await tx.profileChangeRequest.update({
        where: { id },
        data: { status: 'approved', decidedAt, decidedById: actorId },
      });
    });
  }

  private async applyOrgChange(
    id: string,
    status: ApprovalStatus,
    actorId: string,
    decidedAt: Date,
  ) {
    const request = await this.prisma.orgChangeRequest.findUnique({
      where: { id },
    });
    if (!request) throw new NotFoundException('Org change not found');
    if (request.status !== 'pending') {
      throw new BadRequestException(`Org change already ${request.status}`);
    }
    if (status !== 'approved') {
      await this.prisma.orgChangeRequest.update({
        where: { id },
        data: { status, decidedAt, decidedById: actorId },
      });
      return;
    }
    const data: Prisma.EmployeeUpdateInput = {};
    if (request.newDepartmentId) {
      data.department = { connect: { id: request.newDepartmentId } };
    }
    if (request.newPositionId) {
      data.position = { connect: { id: request.newPositionId } };
    }
    if (request.newManagerId) {
      data.manager = { connect: { id: request.newManagerId } };
    }
    if (request.newBaseSalary != null) {
      data.baseSalary = request.newBaseSalary;
    }
    await this.prisma.$transaction(async (tx) => {
      if (Object.keys(data).length > 0) {
        await tx.employee.update({
          where: { id: request.employeeId },
          data,
        });
      }
      await tx.orgChangeRequest.update({
        where: { id },
        data: {
          status: 'applied',
          appliedAt: decidedAt,
          decidedAt,
          decidedById: actorId,
        },
      });
    });
  }

  private async applyExpenseDecision(
    relatedId: string | null,
    status: ApprovalStatus,
    actorId: string,
    note?: string,
  ) {
    if (!relatedId) {
      throw new BadRequestException('Expense approval is missing relatedId');
    }
    const claim = await this.prisma.expenseClaim.findUnique({
      where: { id: relatedId },
    });
    if (!claim) throw new NotFoundException('Expense claim not found');
    if (claim.status !== 'pending' && claim.status !== 'returned') {
      throw new BadRequestException(`Expense claim already ${claim.status}`);
    }
    const next =
      status === 'approved' ? 'approved' : status === 'rejected' ? 'rejected' : 'returned';
    await this.prisma.expenseClaim.update({
      where: { id: relatedId },
      data: {
        status: next,
        decidedAt: new Date(),
        decidedById: actorId,
        note: note ?? claim.note,
      },
    });
  }
}
