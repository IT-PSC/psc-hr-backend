import { NotificationsService } from '../notifications/notifications.service';
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { can, canViewSalary, filterByScope } from '../../common/roles/can';
import type { CurrentUser, JwtPayload } from '../../common/roles/types';
import {
  ContractListQueryDto,
  CreateContractDto,
  CreateContractTemplateDto,
  UpdateContractDto,
  UpdateContractTemplateDto,
} from './dto/contract.dto';

@Injectable()
export class ContractsService {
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

  private map(row: {
    id: string;
    employeeId: string;
    title: string;
    contractType: string | null;
    startDate: string;
    endDate: string | null;
    status: string;
    signedAt: Date | null;
    salary: Prisma.Decimal | null;
    probationEndDate: string | null;
    templateId: string | null;
    previousContractId: string | null;
    notes: string | null;
    managerRecommendRenew?: boolean | null;
    managerRecommendBy?: string | null;
    managerRecommendAt?: Date | null;
    archivedAt: Date | null;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      employeeId: row.employeeId,
      title: row.title,
      contractType: row.contractType ?? undefined,
      startDate: row.startDate,
      endDate: row.endDate ?? undefined,
      status: row.status,
      signedAt: row.signedAt?.toISOString(),
      salary: row.salary != null ? Number(row.salary) : undefined,
      probationEndDate: row.probationEndDate ?? undefined,
      templateId: row.templateId ?? undefined,
      previousContractId: row.previousContractId ?? undefined,
      notes: row.notes ?? undefined,
      managerRecommendRenew: row.managerRecommendRenew ?? null,
      managerRecommendBy: row.managerRecommendBy ?? null,
      managerRecommendAt: row.managerRecommendAt?.toISOString() ?? null,
      archivedAt: row.archivedAt?.toISOString(),
      createdAt: row.createdAt.toISOString(),
    };
  }

  /** Pay is hidden from line managers; internal notes are for contract editors only. */
  private present(user: CurrentUser, row: Parameters<ContractsService['map']>[0]) {
    const contract = this.map(row);
    return {
      ...contract,
      salary: canViewSalary(user, row.employeeId) ? contract.salary : undefined,
      notes: can(user, 'contracts', 'edit', { employeeId: row.employeeId })
        ? contract.notes
        : undefined,
    };
  }

  async listTemplates() {
    const rows = await this.prisma.contractTemplate.findMany({
      orderBy: { name: 'asc' },
    });
    return { items: rows };
  }

  async createTemplate(dto: CreateContractTemplateDto) {
    return this.prisma.contractTemplate.create({
      data: {
        name: dto.name.trim(),
        nameKm: dto.nameKm,
        contractType: dto.contractType ?? 'fixed',
        bodyEn: dto.bodyEn ?? '',
        bodyKm: dto.bodyKm ?? '',
      },
    });
  }

  async updateTemplate(id: string, dto: UpdateContractTemplateDto) {
    const existing = await this.prisma.contractTemplate.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Contract template not found');
    return this.prisma.contractTemplate.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        nameKm: dto.nameKm === undefined ? undefined : dto.nameKm,
        contractType: dto.contractType,
        bodyEn: dto.bodyEn,
        bodyKm: dto.bodyKm,
      },
    });
  }

  async deleteTemplate(id: string) {
    const existing = await this.prisma.contractTemplate.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Contract template not found');
    await this.prisma.contractTemplate.delete({ where: { id } });
    return { id, deleted: true };
  }

  async list(payload: JwtPayload, query: ContractListQueryDto) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'contracts', 'view')) return { items: [] };
    const where: Prisma.EmploymentContractWhereInput = {};
    if (query.employeeId) where.employeeId = query.employeeId;
    if (query.status) where.status = query.status;
    const rows = await this.prisma.employmentContract.findMany({
      where,
      orderBy: { startDate: 'desc' },
      take: 200,
    });
    return {
      items: filterByScope(
        user,
        'contracts',
        'view',
        rows.map((r) => this.present(user, r)),
      ),
    };
  }

  async getOne(id: string, payload: JwtPayload) {
    const row = await this.prisma.employmentContract.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Contract not found');
    const user = this.toCurrentUser(payload);
    if (!can(user, 'contracts', 'view', { employeeId: row.employeeId })) {
      throw new ForbiddenException('Cannot view this contract');
    }
    return this.present(user, row);
  }

  async create(dto: CreateContractDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'contracts', 'create')) {
      throw new ForbiddenException('Missing permission: contracts:create');
    }
    const row = await this.prisma.employmentContract.create({
      data: {
        employeeId: dto.employeeId,
        title: dto.title,
        contractType: dto.contractType,
        startDate: dto.startDate,
        endDate: dto.endDate,
        salary: dto.salary,
        probationEndDate: dto.probationEndDate,
        templateId: dto.templateId,
        notes: dto.notes,
        status: 'draft',
      },
    });
    return this.present(user, row);
  }

  async update(id: string, dto: UpdateContractDto, payload: JwtPayload) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'contracts', 'edit')) {
      throw new ForbiddenException('Missing permission: contracts:edit');
    }
    const existing = await this.prisma.employmentContract.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Contract not found');
    if (existing.status === 'archived') {
      throw new ForbiddenException('Archived contracts cannot be edited');
    }
    const data: Prisma.EmploymentContractUpdateInput = {
      title: dto.title,
      contractType: dto.contractType,
      startDate: dto.startDate,
      endDate: dto.endDate === undefined ? undefined : dto.endDate,
      salary: dto.salary,
      probationEndDate:
        dto.probationEndDate === undefined ? undefined : dto.probationEndDate,
      notes: dto.notes === undefined ? undefined : dto.notes,
    };
    if (dto.managerRecommendRenew !== undefined) {
      data.managerRecommendRenew = dto.managerRecommendRenew;
      data.managerRecommendBy =
        dto.managerRecommendBy === undefined
          ? (payload.employeeId ?? payload.sub)
          : dto.managerRecommendBy;
      data.managerRecommendAt =
        dto.managerRecommendAt === undefined
          ? new Date()
          : dto.managerRecommendAt
            ? new Date(dto.managerRecommendAt)
            : null;
    } else if (dto.managerRecommendBy !== undefined) {
      data.managerRecommendBy = dto.managerRecommendBy;
    } else if (dto.managerRecommendAt !== undefined) {
      data.managerRecommendAt = dto.managerRecommendAt
        ? new Date(dto.managerRecommendAt)
        : null;
    }
    if (dto.status) {
      data.status = dto.status;
      if (dto.status === 'active' && !existing.signedAt) {
        data.signedAt = new Date();
      }
      if (dto.status === 'archived') {
        data.archivedAt = new Date();
      }
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const row = await tx.employmentContract.update({
        where: { id },
        data,
      });
      if (row.status === 'active' && existing.status !== 'active') {
        await this.notifications.recordForEmployees(tx, [row.employeeId], payload.sub, {
          title: 'Employment contract activated',
          message: 'Open your profile to review the update.',
          link: '/profile',
          dedupKey: `contract-activated:${row.id}`,
        });
      }
      return row;
    });
    return this.present(user, row);
  }

  async renew(id: string, payload: JwtPayload, endDate?: string) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'contracts', 'create') && !can(user, 'contracts', 'edit')) {
      throw new ForbiddenException('Missing permission to renew contract');
    }
    const old = await this.prisma.employmentContract.findUnique({ where: { id } });
    if (!old) throw new NotFoundException('Contract not found');
    const startDate = old.endDate ?? old.startDate;
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.employmentContract.update({
        where: { id },
        data: { status: 'archived', archivedAt: new Date() },
      });
      return tx.employmentContract.create({
        data: {
          employeeId: old.employeeId,
          title: `${old.title} (renewed)`,
          contractType: old.contractType,
          startDate,
          endDate: endDate ?? null,
          salary: old.salary,
          probationEndDate: null,
          templateId: old.templateId,
          previousContractId: old.id,
          status: 'draft',
        },
      });
    });
    return this.present(user, row);
  }

  async archive(id: string, payload: JwtPayload) {
    return this.update(id, { status: 'archived' }, payload);
  }
}
