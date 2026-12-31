import { NotificationsService } from '../notifications/notifications.service';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PerformanceCycle, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { can, filterByScope, getScope, hasCompanyScope } from '../../common/roles/can';
import type { CurrentUser, JwtPayload } from '../../common/roles/types';
import {
  CreateCycleDto,
  CreateGoalDto,
  CreateReviewDto,
  UpdateCycleDto,
  UpdateGoalDto,
  UpdateReviewDto,
} from './dto/performance.dto';

@Injectable()
export class PerformanceService {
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

  private employeeViewWhere(user: CurrentUser) {
    const scope = getScope(user, 'performance', 'view');
    if (scope === 'own') return { employeeId: user.employeeId };
    if (scope === 'team') return { employeeId: { in: [user.employeeId, ...(user.teamIds ?? [])] } };
    return undefined;
  }

  // ── Cycles ────────────────────────────────────────────────────

  async listCycles(payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'performance', 'view')) return { items: [] };
    const own = getScope(user, 'performance', 'view') === 'own';
    const rows = await this.prisma.performanceCycle.findMany({
      where: own ? { participantIds: { has: user.employeeId } } : undefined,
      orderBy: { startDate: 'desc' },
      take: 100,
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        startDate: r.startDate,
        endDate: r.endDate,
        status: r.status,
        ratingScale: r.ratingScale,
        participantIds: own ? [user.employeeId] : r.participantIds,
        createdBy: r.createdBy,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  async createCycle(dto: CreateCycleDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (
      !hasCompanyScope(user, 'performance', 'create') &&
      !hasCompanyScope(user, 'performance', 'edit')
    ) {
      throw new ForbiddenException('Missing permission to manage performance cycles');
    }
    this.validateCycleDates(dto.startDate, dto.endDate);
    return this.prisma.$transaction(async (tx) => {
      const cycle = await tx.performanceCycle.create({
        data: {
          name: dto.name,
          startDate: dto.startDate,
          endDate: dto.endDate,
          ratingScale: dto.ratingScale ?? 5,
          participantIds: [...new Set(dto.participantIds ?? [])],
          createdBy: payload.employeeId ?? payload.sub,
          status: dto.status ?? 'draft',
        },
      });
      await this.assignCycleReviews(tx, cycle, payload.sub);
      return cycle;
    });
  }

  async updateCycle(id: string, dto: UpdateCycleDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!hasCompanyScope(user, 'performance', 'edit')) {
      throw new ForbiddenException('Missing permission to manage performance cycles');
    }
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.performanceCycle.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Performance cycle not found');
      const startDate = dto.startDate ?? existing.startDate;
      const endDate = dto.endDate ?? existing.endDate;
      this.validateCycleDates(startDate, endDate);
      if (dto.ratingScale !== undefined && dto.ratingScale < existing.ratingScale) {
        const higherRating = await tx.performanceReview.findFirst({
          where: { cycleId: id, OR: [{ rating: { gt: dto.ratingScale } }, { selfRating: { gt: dto.ratingScale } }] },
          select: { id: true },
        });
        if (higherRating) throw new BadRequestException('The rating scale is below a rating already saved in this cycle');
      }
      const cycle = await tx.performanceCycle.update({
        where: { id },
        data: {
          status: dto.status,
          name: dto.name,
          startDate: dto.startDate,
          endDate: dto.endDate,
          ratingScale: dto.ratingScale,
          participantIds: dto.participantIds ? [...new Set(dto.participantIds)] : undefined,
        },
      });
      if (endDate !== existing.endDate) {
        await tx.performanceReview.updateMany({
          where: { cycleId: id, dueDate: existing.endDate, status: { in: ['draft', 'self_review', 'manager_review'] } },
          data: { dueDate: endDate },
        });
      }
      await this.assignCycleReviews(tx, cycle, payload.sub);
      return cycle;
    });
  }

  private validateCycleDates(start: string, end: string) {
    const canonicalDate = (value: string) => {
      const date = new Date(`${value}T00:00:00Z`);
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    };
    if (!canonicalDate(start) || !canonicalDate(end) || end < start) {
      throw new BadRequestException('Enter a valid review period with an end date on or after the start date');
    }
  }

  private cycleReviewId(cycleId: string, employeeId: string) {
    return `review:${cycleId}:${employeeId}`;
  }

  private async assignCycleReviews(tx: Prisma.TransactionClient, cycle: PerformanceCycle, actorId: string) {
    if (cycle.status !== 'open' || !cycle.participantIds.length) return;
    const assigned = await tx.performanceReview.findMany({
      where: { cycleId: cycle.id, employeeId: { in: cycle.participantIds } },
      select: { employeeId: true },
    });
    const assignedIds = new Set(assigned.map(({ employeeId }) => employeeId));
    const missingIds = cycle.participantIds.filter((employeeId) => !assignedIds.has(employeeId));
    if (!missingIds.length) return;
    const employees = await tx.employee.findMany({
      where: { id: { in: missingIds } },
      select: { id: true, managerId: true },
    });
    if (employees.length !== missingIds.length) {
      throw new BadRequestException('One or more selected participants could not be found');
    }
    const created = await tx.performanceReview.createManyAndReturn({
      data: employees.map(({ id, managerId }) => ({
        id: this.cycleReviewId(cycle.id, id),
        employeeId: id,
        reviewerId: managerId === id ? null : managerId,
        cycleId: cycle.id,
        dueDate: cycle.endDate,
        status: 'draft',
      })),
      select: { employeeId: true },
      skipDuplicates: true,
    });
    await this.notifications.recordForEmployees(tx, created.map(({ employeeId }) => employeeId), actorId, {
      title: 'Self-review requested',
      message: 'Your performance review is open.',
      link: `/performance?${new URLSearchParams({ view: 'reviews', cycleId: cycle.id })}`,
      dedupKey: `performance-cycle:${cycle.id}:assigned`,
    });
  }

  // ── Goals ─────────────────────────────────────────────────────

  async listGoals(payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'performance', 'view')) return { items: [] };
    const rows = await this.prisma.performanceGoal.findMany({
      where: this.employeeViewWhere(user),
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return {
      items: filterByScope(
        user,
        'performance',
        'view',
        rows.map((r) => ({
          id: r.id,
          employeeId: r.employeeId,
          cycleId: r.cycleId ?? undefined,
          title: r.title,
          titleKm: r.titleKm ?? undefined,
          progress: r.progress,
          dueDate: r.dueDate ?? undefined,
          status: r.status,
          approvalStatus: r.approvalStatus,
          createdAt: r.createdAt.toISOString(),
        })),
      ),
    };
  }

  async createGoal(dto: CreateGoalDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'performance', 'edit') && !can(user, 'performance', 'create')) {
      throw new ForbiddenException('Missing permission: performance:edit');
    }
    if (getScope(user, 'performance', 'edit') === 'own' && !can(user, 'performance', 'create')) {
      throw new ForbiddenException('Missing permission to create performance records');
    }
    const target = { employeeId: dto.employeeId };
    if (
      !can(user, 'performance', 'edit', target) &&
      !can(user, 'performance', 'create', target)
    ) {
      throw new ForbiddenException('Cannot edit another employee’s performance record');
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const row = await tx.performanceGoal.create({
        data: {
          employeeId: dto.employeeId,
          title: dto.title,
          titleKm: dto.titleKm,
          cycleId: dto.cycleId,
          dueDate: dto.dueDate,
        },
      });
      await this.notifications.recordForEmployees(tx, [row.employeeId], payload.sub, {
        title: 'Performance goal assigned',
        message: row.title,
        link: '/performance?view=reviews',
      });
      return row;
    });
    return {
      id: row.id,
      employeeId: row.employeeId,
      title: row.title,
      progress: row.progress,
      status: row.status,
      cycleId: row.cycleId ?? undefined,
    };
  }

  async updateGoal(id: string, dto: UpdateGoalDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'performance', 'edit')) {
      throw new ForbiddenException('Missing permission: performance:edit');
    }
    const existing = await this.prisma.performanceGoal.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Goal not found');
    if (!can(user, 'performance', 'edit', { employeeId: existing.employeeId })) {
      throw new ForbiddenException('Cannot edit another employee’s performance record');
    }
    if (getScope(user, 'performance', 'edit') === 'own' &&
        (dto.title !== undefined || dto.approvalStatus !== undefined || dto.dueDate !== undefined ||
          (dto.status !== undefined && !['on_track', 'at_risk', 'done'].includes(dto.status)))) {
      throw new ForbiddenException('Employees can update goal progress and status only');
    }
    const row = await this.prisma.performanceGoal.update({
      where: { id },
      data: {
        title: dto.title,
        progress: dto.progress,
        status: dto.status,
        approvalStatus: dto.approvalStatus,
        dueDate: dto.dueDate === undefined ? undefined : dto.dueDate,
      },
    });
    return {
      id: row.id,
      employeeId: row.employeeId,
      title: row.title,
      progress: row.progress,
      status: row.status,
      approvalStatus: row.approvalStatus,
    };
  }

  // ── Reviews ───────────────────────────────────────────────────

  private canSeeManagerFeedback(review: { employeeId: string; status: string }, user: CurrentUser) {
    return review.employeeId !== user.employeeId
      || ['pending_ack', 'acknowledged', 'completed'].includes(review.status);
  }

  async listReviews(payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'performance', 'view')) return { items: [] };
    const rows = await this.prisma.performanceReview.findMany({
      where: this.employeeViewWhere(user),
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return {
      items: filterByScope(
        user,
        'performance',
        'view',
        rows.map((r) => ({
          id: r.id,
          employeeId: r.employeeId,
          reviewerId: r.reviewerId ?? undefined,
          cycleId: r.cycleId ?? undefined,
          rating: this.canSeeManagerFeedback(r, user) ? r.rating ?? undefined : undefined,
          selfRating: r.selfRating ?? undefined,
          selfComment: r.selfComment ?? undefined,
          managerComment: this.canSeeManagerFeedback(r, user) ? r.managerComment ?? undefined : undefined,
          status: r.status,
          dueDate: r.dueDate ?? undefined,
          acknowledgedAt: r.acknowledgedAt?.toISOString(),
          createdAt: r.createdAt.toISOString(),
        })),
      ),
    };
  }

  async createReview(dto: CreateReviewDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'performance', 'edit') && !can(user, 'performance', 'create')) {
      throw new ForbiddenException('Missing permission: performance:edit');
    }
    if (getScope(user, 'performance', 'edit') === 'own' && !can(user, 'performance', 'create')) {
      throw new ForbiddenException('Missing permission to create performance records');
    }
    const target = { employeeId: dto.employeeId };
    if (
      !can(user, 'performance', 'edit', target) &&
      !can(user, 'performance', 'create', target)
    ) {
      throw new ForbiddenException('Cannot edit another employee’s performance record');
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const data = {
        employeeId: dto.employeeId,
        reviewerId: dto.reviewerId,
        cycleId: dto.cycleId,
        dueDate: dto.dueDate,
        status: 'draft',
      };
      const cycleId = dto.cycleId;
      if (cycleId) {
        const existing = await tx.performanceReview.findFirst({
          where: { employeeId: dto.employeeId, cycleId },
        });
        if (existing) return existing;
      }
      const created = cycleId
        ? (await tx.performanceReview.createManyAndReturn({
            data: [{ ...data, id: this.cycleReviewId(cycleId, dto.employeeId) }],
            skipDuplicates: true,
          }))[0]
        : await tx.performanceReview.create({ data });
      if (!created && cycleId) {
        return tx.performanceReview.findUniqueOrThrow({ where: { id: this.cycleReviewId(cycleId, dto.employeeId) } });
      }
      await this.notifications.recordForEmployees(tx, [created.employeeId], payload.sub, {
        title: 'Self-review requested',
        message: 'Open Performance to start your review.',
        link: `/performance?${new URLSearchParams({ view: 'reviews', ...(cycleId ? { cycleId } : {}) })}`,
      });
      return created;
    });
    return {
      id: row.id,
      employeeId: row.employeeId,
      reviewerId: row.reviewerId ?? undefined,
      cycleId: row.cycleId ?? undefined,
      status: row.status,
    };
  }

  async updateReview(id: string, dto: UpdateReviewDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'performance', 'edit')) {
      throw new ForbiddenException('Missing permission: performance:edit');
    }
    const existing = await this.prisma.performanceReview.findUnique({
      where: { id },
      include: { cycle: { select: { ratingScale: true, status: true } } },
    });
    if (!existing) throw new NotFoundException('Review not found');
    if (!can(user, 'performance', 'edit', { employeeId: existing.employeeId })) {
      throw new ForbiddenException('Cannot edit another employee’s performance record');
    }
    const editScope = getScope(user, 'performance', 'edit');
    if (editScope === 'own' || (editScope === 'team' && existing.employeeId === user.employeeId)) {
      const isSelfReview = ['draft', 'self_review'].includes(existing.status) &&
        (dto.status === undefined || dto.status === 'self_review' || dto.status === 'manager_review');
      const isAcknowledgment = existing.status === 'pending_ack' && dto.status === 'acknowledged' &&
        dto.selfComment === undefined && dto.selfRating === undefined;
      if (dto.rating !== undefined || dto.managerComment !== undefined || dto.dueDate !== undefined ||
          (!isSelfReview && !isAcknowledgment)) {
        throw new ForbiddenException('Employees can submit a self-review or acknowledge released results');
      }
    }
    if (editScope === 'team' && existing.employeeId !== user.employeeId &&
        (existing.reviewerId !== user.employeeId || existing.status !== 'manager_review' ||
          (dto.status !== undefined && dto.status !== 'pending_ack') ||
          dto.selfRating !== undefined || dto.selfComment !== undefined || dto.dueDate !== undefined)) {
      throw new ForbiddenException('Only the assigned reviewer can submit a team review');
    }
    if (existing.cycle && existing.cycle.status !== 'open' && dto.status !== 'acknowledged') {
      throw new ConflictException('This performance cycle is not open for review updates');
    }
    const scale = existing.cycle?.ratingScale ?? 5;
    if ((dto.rating ?? 0) > scale || (dto.selfRating ?? 0) > scale) {
      throw new BadRequestException(`Review rating must be between 1 and ${scale}`);
    }
    if (dto.status === 'manager_review' &&
        (!(dto.selfRating ?? existing.selfRating) || !(dto.selfComment ?? existing.selfComment)?.trim())) {
      throw new BadRequestException('Add a rating and reflection before submitting your self-review');
    }
    if (dto.status === 'pending_ack' &&
        (!(dto.rating ?? existing.rating) || !(dto.managerComment ?? existing.managerComment)?.trim())) {
      throw new BadRequestException('Add a rating and feedback before releasing the review');
    }
    const data: Record<string, unknown> = {
      rating: dto.rating,
      selfRating: dto.selfRating,
      selfComment: dto.selfComment === undefined ? undefined : dto.selfComment,
      managerComment:
        dto.managerComment === undefined ? undefined : dto.managerComment,
      status: dto.status,
      dueDate: dto.dueDate === undefined ? undefined : dto.dueDate,
    };
    if (dto.status === 'acknowledged' && !existing.acknowledgedAt) {
      data.acknowledgedAt = new Date();
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const result = await tx.performanceReview.updateMany({
        where: { id, updatedAt: existing.updatedAt },
        data,
      });
      if (result.count !== 1) {
        throw new ConflictException('The review changed. Reload it before saving again.');
      }
      const row = await tx.performanceReview.findUniqueOrThrow({ where: { id } });
      if (existing.status !== row.status && ['manager_review', 'pending_ack'].includes(row.status)) {
        await this.notifications.recordForEmployees(
          tx, [row.status === 'manager_review' ? row.reviewerId : row.employeeId], payload.sub, {
            title: 'Performance review ready',
            message: 'Open Performance to review the latest update.',
            link: `/performance?${new URLSearchParams({
              view: 'reviews',
              ...(row.cycleId ? { cycleId: row.cycleId } : {}),
              employeeId: row.employeeId,
            })}`,
            dedupKey: `performance-review:${row.id}:${row.status}`,
          },
        );
      }
      return row;
    });
    return {
      id: row.id,
      employeeId: row.employeeId,
      rating: this.canSeeManagerFeedback(row, user) ? row.rating ?? undefined : undefined,
      selfRating: row.selfRating ?? undefined,
      status: row.status,
      managerComment: this.canSeeManagerFeedback(row, user) ? row.managerComment ?? undefined : undefined,
      selfComment: row.selfComment ?? undefined,
    };
  }
}
