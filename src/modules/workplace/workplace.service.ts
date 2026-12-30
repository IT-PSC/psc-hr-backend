import { NotificationsService } from '../notifications/notifications.service';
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
import {
  CreateKudosDto,
  CreateLetterDto,
  CreateSuggestionDto,
  CreateSurveyDto,
  SurveyResponseDto,
  UpdateLetterDto,
  UpdateSuggestionDto,
  UpdateSurveyDto,
} from './dto/workplace.dto';

@Injectable()
export class WorkplaceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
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

  // ── Letters ───────────────────────────────────────────────────

  private mapLetter(row: {
    id: string;
    employeeId: string;
    kind: string;
    purpose: string | null;
    language: string;
    copies: number;
    status: string;
    approvalId: string | null;
    submittedAt: Date;
    approvedAt: Date | null;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      employeeId: row.employeeId,
      kind: row.kind,
      purpose: row.purpose ?? undefined,
      language: row.language,
      copies: row.copies,
      status: row.status,
      approvalId: row.approvalId ?? undefined,
      submittedAt: row.submittedAt.toISOString(),
      approvedAt: row.approvedAt?.toISOString(),
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listLetters(payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'letters', 'view')) return { items: [] };
    const rows = await this.prisma.letterRequest.findMany({
      orderBy: { submittedAt: 'desc' },
      take: 200,
    });
    return {
      items: filterByScope(
        user,
        'letters',
        'view',
        rows.map((r) => this.mapLetter(r)),
      ),
    };
  }

  async createLetter(dto: CreateLetterDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'letters', 'create')) {
      throw new ForbiddenException('Missing permission: letters:create');
    }
    const employeeId = dto.employeeId ?? payload.employeeId;
    if (!employeeId) throw new BadRequestException('employeeId required');
    if (!can(user, 'letters', 'create', { employeeId })) {
      throw new ForbiddenException('Cannot request a letter for this employee');
    }


    return this.prisma.$transaction(async (tx) => {
      const row = await tx.letterRequest.create({
        data: {
          employeeId,
          kind: dto.kind,
          purpose: dto.purpose,
          language: dto.language ?? 'en',
          copies: dto.copies ?? 1,
          status: 'pending',
        },
      });
      const approval = await this.approvals.createInTx(tx, {
        type: 'letter_request',
        requesterId: employeeId,
        summary: `Letter: ${dto.kind}`,
        relatedId: row.id,
        relatedType: 'letter_request',
      });
      const updated = await tx.letterRequest.update({
        where: { id: row.id },
        data: { approvalId: approval.id },
      });
      return this.mapLetter(updated);
    });
  }

  async updateLetter(id: string, dto: UpdateLetterDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'letters', 'edit') && !can(user, 'letters', 'approve')) {
      throw new ForbiddenException('Missing permission: letters:edit');
    }
    const existing = await this.prisma.letterRequest.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Letter request not found');
    const row = await this.prisma.$transaction(async (tx) => {
      const row = await tx.letterRequest.update({
        where: { id },
        data: {
          status: dto.status,
          purpose: dto.purpose === undefined ? undefined : dto.purpose,
          approvedAt:
            dto.status === 'approved' || dto.status === 'ready'
              ? new Date()
              : undefined,
        },
      });
      if (existing.status !== row.status) {
        await this.notifications.recordForEmployees(tx, [row.employeeId], payload.sub, {
          title: 'Letter request updated',
          message: 'Open My Requests to see the latest status.',
          link: '/my-requests',
        });
      }
      return row;
    });
    return this.mapLetter(row);
  }

  async applyLetterApprovalDecision(
    id: string,
    status: 'approved' | 'rejected',
    _actorId: string,
  ) {
    const row = await this.prisma.letterRequest.findUnique({ where: { id } });
    if (!row || row.status !== 'pending') return;
    await this.prisma.letterRequest.update({
      where: { id },
      data: {
        status: status === 'approved' ? 'approved' : 'rejected',
        approvedAt: status === 'approved' ? new Date() : undefined,
      },
    });
  }

  // ── Recognition / Kudos ───────────────────────────────────────

  private kudosRecipients(user: CurrentUser): Prisma.EmployeeWhereInput {
    const scope = getScope(user, 'recognition', 'create');
    return {
      id: { not: user.employeeId, ...(scope === 'team' ? { in: user.teamIds ?? [] } : {}) },
      status: { in: ['active', 'probation', 'on_leave'] },
      ...(scope === 'department' ? { departmentId: user.departmentId ?? null } : {}),
    };
  }

  async listKudosRecipients(payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!user.employeeId || !can(user, 'recognition', 'create')) return { items: [] };
    const items = await this.prisma.employee.findMany({
      where: this.kudosRecipients(user),
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
    return { items };
  }

  async listKudos(payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    const scope = getScope(user, 'recognition', 'view');
    if (!scope) return { items: [] };
    const employeeIds = [user.employeeId, ...(scope === 'team' ? user.teamIds ?? [] : [])];
    const rows = await this.prisma.kudosItem.findMany({
      where: {
        hidden: false,
        ...(scope === 'company' ? {} : {
          OR: [{ fromEmployeeId: { in: employeeIds } }, { toEmployeeId: { in: employeeIds } }],
        }),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        fromEmployeeId: r.fromEmployeeId,
        toEmployeeId: r.toEmployeeId,
        message: r.message,
        category: r.category,
        hidden: r.hidden,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  async createKudos(dto: CreateKudosDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'recognition', 'create')) {
      throw new ForbiddenException('Missing permission: recognition:create');
    }
    const fromEmployeeId = payload.employeeId;
    if (!fromEmployeeId) throw new BadRequestException('employeeId required');
    const message = dto.message.trim();
    if (!message) throw new BadRequestException('A kudos message is required');
    const recipient = await this.prisma.employee.findFirst({
      where: { AND: [this.kudosRecipients(user), { id: dto.toEmployeeId }] },
      select: { id: true },
    });
    if (!recipient) throw new NotFoundException('Eligible recipient not found');
    const row = await this.prisma.$transaction(async (tx) => {
      const row = await tx.kudosItem.create({
        data: {
          fromEmployeeId,
          toEmployeeId: dto.toEmployeeId,
          message,
          category: dto.category ?? 'great_work',
        },
      });
      await this.notifications.recordForEmployees(tx, [row.toEmployeeId], payload.sub, {
        title: 'You received kudos',
        message: 'Open Recognition to read the message.',
        link: '/recognition',
      });
      return row;
    });
    return {
      id: row.id,
      fromEmployeeId: row.fromEmployeeId,
      toEmployeeId: row.toEmployeeId,
      message: row.message,
      category: row.category,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async hideKudos(id: string, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'recognition', 'edit')) {
      throw new ForbiddenException('Missing permission: recognition:edit');
    }
    const existing = await this.prisma.kudosItem.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Kudos not found');
    const row = await this.prisma.kudosItem.update({
      where: { id },
      data: { hidden: true },
    });
    return { id: row.id, hidden: row.hidden };
  }

  // ── Surveys ───────────────────────────────────────────────────

  async listSurveys(payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'surveys', 'view')) return { items: [] };
    const canManage = can(user, 'surveys', 'create') || can(user, 'surveys', 'edit');
    const rows = await this.prisma.pulseSurvey.findMany({
      where: getScope(user, 'surveys', 'view') === 'company' ? undefined : {
        active: true,
        target: { in: user.departmentId ? ['all', user.departmentId] : ['all'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        _count: { select: { responses: true } },
        participations: payload.employeeId
          ? { where: { employeeId: payload.employeeId }, select: { surveyId: true } }
          : false,
      },
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        title: r.title,
        questions: r.questions,
        target: r.target,
        openDate: r.openDate ?? undefined,
        closeDate: r.closeDate ?? undefined,
        active: r.active,
        createdBy: r.createdBy,
        responseCount: canManage ? r._count.responses : undefined,
        responded: !!r.participations?.length,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  async createSurvey(dto: CreateSurveyDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'surveys', 'create')) {
      throw new ForbiddenException('Missing permission: surveys:create');
    }
    const row = await this.prisma.pulseSurvey.create({
      data: {
        title: dto.title,
        questions: dto.questions as Prisma.InputJsonValue,
        target: dto.target ?? 'all',
        openDate: dto.openDate,
        closeDate: dto.closeDate,
        createdBy: payload.employeeId ?? payload.sub,
        active: true,
      },
    });
    return {
      id: row.id,
      title: row.title,
      questions: row.questions,
      target: row.target,
      active: row.active,
      createdBy: row.createdBy,
    };
  }

  async updateSurvey(id: string, dto: UpdateSurveyDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'surveys', 'edit')) {
      throw new ForbiddenException('Missing permission: surveys:edit');
    }
    const existing = await this.prisma.pulseSurvey.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Survey not found');
    const row = await this.prisma.pulseSurvey.update({
      where: { id },
      data: {
        title: dto.title,
        active: dto.active,
        openDate: dto.openDate === undefined ? undefined : dto.openDate,
        closeDate: dto.closeDate === undefined ? undefined : dto.closeDate,
        questions:
          dto.questions === undefined
            ? undefined
            : (dto.questions as Prisma.InputJsonValue),
      },
    });
    return {
      id: row.id,
      title: row.title,
      active: row.active,
      questions: row.questions,
    };
  }

  async submitSurveyResponse(
    surveyId: string,
    dto: SurveyResponseDto,
    payload: JwtPayload,
  ) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'surveys', 'view')) {
      throw new ForbiddenException('Missing permission: surveys:view');
    }
    const survey = await this.prisma.pulseSurvey.findUnique({
      where: { id: surveyId },
    });
    const employeeId = payload.employeeId;
    if (!employeeId) throw new ForbiddenException('An employee profile is required');
    if (!survey || (survey.target !== 'all' && survey.target !== user.departmentId)) {
      throw new NotFoundException('Survey not found');
    }
    const today = todayYmdPhnomPenh();
    if (!survey.active || (survey.openDate && survey.openDate > today) ||
        (survey.closeDate && survey.closeDate < today)) {
      throw new BadRequestException('Survey is closed');
    }

    const row = await this.prisma.$transaction(async (tx) => {
      await tx.pulseSurveyParticipation.create({ data: { surveyId, employeeId } });
      return tx.pulseSurveyResponse.create({
        data: {
          surveyId,
          departmentId: payload.departmentId,
          answers: dto.answers as Prisma.InputJsonValue,
        },
      });
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('You have already responded to this survey');
      }
      throw error;
    });
    return {
      id: row.id,
      surveyId: row.surveyId,
      submittedAt: row.submittedAt.toISOString(),
    };
  }

  // ── Suggestions ───────────────────────────────────────────────

  async listSuggestions(payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'suggestions', 'view')) return { items: [] };
    const canEdit = can(user, 'suggestions', 'edit');
    const rows = await this.prisma.suggestionItem.findMany({
      where: getScope(user, 'suggestions', 'view') === 'company' ? undefined : {
        OR: [{ showOnBoard: true }, ...(user.employeeId ? [{ employeeId: user.employeeId, anonymous: false }] : [])],
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        employeeId: canEdit || !r.anonymous ? (r.employeeId ?? undefined) : undefined,
        anonymous: r.anonymous,
        body: r.body,
        status: r.status,
        publicReply: r.publicReply ?? undefined,
        showOnBoard: r.showOnBoard,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  async createSuggestion(dto: CreateSuggestionDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'suggestions', 'create')) {
      throw new ForbiddenException('Missing permission: suggestions:create');
    }
    const row = await this.prisma.suggestionItem.create({
      data: {
        body: dto.body,
        anonymous: dto.anonymous ?? false,
        employeeId: dto.anonymous ? null : payload.employeeId,
        status: 'new',
      },
    });
    return {
      id: row.id,
      body: row.body,
      anonymous: row.anonymous,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async updateSuggestion(
    id: string,
    dto: UpdateSuggestionDto,
    payload: JwtPayload,
  ) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'suggestions', 'edit')) {
      throw new ForbiddenException('Missing permission: suggestions:edit');
    }
    const existing = await this.prisma.suggestionItem.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Suggestion not found');
    const row = await this.prisma.$transaction(async (tx) => {
      const row = await tx.suggestionItem.update({
        where: { id },
        data: {
          status: dto.status,
          publicReply: dto.publicReply === undefined ? undefined : dto.publicReply,
          showOnBoard: dto.showOnBoard,
        },
      });
      if (!row.anonymous && (existing.status !== row.status || existing.publicReply !== row.publicReply)) {
        await this.notifications.recordForEmployees(tx, [row.employeeId], payload.sub, {
          title: 'Suggestion updated',
          message: 'Open Suggestions to review the latest update.',
          link: '/suggestions',
        });
      }
      return row;
    });
    return {
      id: row.id,
      status: row.status,
      publicReply: row.publicReply ?? undefined,
      showOnBoard: row.showOnBoard,
    };
  }
}
