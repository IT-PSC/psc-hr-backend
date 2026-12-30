import { NotificationsService } from '../notifications/notifications.service';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { can } from '../../common/roles/can';
import type { CurrentUser, JwtPayload } from '../../common/roles/types';
import { FilesService, decodeUploadFileName, type UploadedMulterFile } from '../files/files.service';
import { CreatePolicyDto, UpdatePolicyDto } from './dto/policy.dto';

export type PolicyCategory = 'policy' | 'legal';

@Injectable()
export class PoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly files: FilesService,
  ) {}

  private toCurrentUser(payload: JwtPayload): CurrentUser {
    return {
      employeeId: payload.employeeId ?? '',
      roles: payload.roles ?? [],
      departmentId: payload.departmentId,
      teamIds: payload.teamIds,
    };
  }

  private map(
    row: {
      id: string;
      title: string;
      titleKm: string;
      version: string;
      fileName: string | null;
      fileId?: string | null;
      mimeType?: string | null;
      target: string;
      published: boolean;
      uploadedBy: string;
      uploadedAt: Date;
    },
    ackCount?: number,
    acknowledged?: boolean,
    acknowledgedEmployeeIds?: string[],
  ) {
    return {
      id: row.id,
      title: row.title,
      titleKm: row.titleKm,
      version: row.version,
      fileName: row.fileName ? decodeUploadFileName(row.fileName) : undefined,
      fileId: row.fileId ?? undefined,
      mimeType: row.mimeType ?? undefined,
      target: row.target,
      published: row.published,
      uploadedBy: row.uploadedBy,
      uploadedAt: row.uploadedAt.toISOString(),
      acknowledgementCount: ackCount,
      acknowledged,
      acknowledgedEmployeeIds,
    };
  }

  async list(payload: JwtPayload, category: PolicyCategory = 'policy') {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'policies', 'view')) return { items: [] };
    const canManage = can(user, 'policies', 'edit') || can(user, 'policies', 'create');
    const rows = await this.prisma.policyDocument.findMany({
      where: {
        category,
        ...(canManage ? {} : {
          published: true,
          target: { in: user.departmentId ? ['all', user.departmentId] : ['all'] },
        }),
      },
      include: {
        _count: { select: { acks: true } },
        acks: canManage
          ? { select: { employeeId: true } }
          : payload.employeeId
            ? { where: { employeeId: payload.employeeId }, select: { employeeId: true }, take: 1 }
            : false,
      },
      orderBy: { uploadedAt: 'desc' },
      take: 100,
    });
    return {
      items: rows.map((r) => {
        const ackRows = Array.isArray(r.acks) ? r.acks : [];
        return this.map(
          r,
          r._count.acks,
          payload.employeeId
            ? ackRows.some((ack) => ack.employeeId === payload.employeeId)
            : undefined,
          canManage ? ackRows.map((ack) => ack.employeeId) : undefined,
        );
      }),
    };
  }

  async create(
    dto: CreatePolicyDto,
    payload: JwtPayload,
    category: PolicyCategory = 'policy',
    file?: UploadedMulterFile,
  ) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'policies', 'create')) {
      throw new ForbiddenException('Missing permission: policies:create');
    }
    if (!file) {
      throw new BadRequestException('Upload a PDF or Word document');
    }
    const stored = await this.files.storePolicyFile(payload, file, category);
    const row = await this.prisma.$transaction(async (tx) => {
      const row = await tx.policyDocument.create({
        data: {
          category,
          title: dto.title,
          titleKm: dto.titleKm ?? '',
          version: dto.version ?? '1.0',
          fileName: stored.fileName,
          fileId: stored.id,
          mimeType: stored.mimeType,
          target: dto.target ?? 'all',
          published: dto.published === true || dto.published === 'true',
          uploadedBy: payload.sub,
        },
      });
      if (row.published) {
        await this.notifications.recordForAudience(tx, 'policies', payload.sub, {
          title: category === 'legal' ? 'New legal document' : 'New policy',
          message: row.title,
          messageKm: row.titleKm || row.title,
          link: category === 'legal' ? '/legal' : '/policies',
          dedupKey: `policies:${row.id}:${row.target}`,
        }, { departmentId: row.target === 'all' ? undefined : row.target });
      }
      return row;
    });
    return this.map(row, 0, false);
  }

  async replaceFile(
    id: string,
    payload: JwtPayload,
    category: PolicyCategory = 'policy',
    file?: UploadedMulterFile,
  ) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'policies', 'edit')) {
      throw new ForbiddenException('Missing permission: policies:edit');
    }
    if (!file) throw new BadRequestException('Upload a PDF or Word document');
    const existing = await this.prisma.policyDocument.findUnique({ where: { id, category } });
    if (!existing) throw new NotFoundException('Policy not found');
    const stored = await this.files.storePolicyFile(payload, file, category);
    const row = await this.prisma.policyDocument.update({
      where: { id, category },
      data: {
        fileName: stored.fileName,
        fileId: stored.id,
        mimeType: stored.mimeType,
      },
    });
    return this.map(row);
  }

  async openFile(id: string, payload: JwtPayload, category: PolicyCategory = 'policy') {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'policies', 'view')) {
      throw new ForbiddenException('Missing permission: policies:view');
    }
    const canManage = can(user, 'policies', 'edit') || can(user, 'policies', 'create');
    const row = await this.prisma.policyDocument.findUnique({ where: { id, category } });
    if (!row || !row.fileId) throw new NotFoundException('Policy file not found');
    if (
      !canManage &&
      (!row.published ||
        (row.target !== 'all' && row.target !== user.departmentId))
    ) {
      throw new NotFoundException('Policy file not found');
    }
    return this.files.openStoredFile(row.fileId);
  }

  async update(id: string, dto: UpdatePolicyDto, payload: JwtPayload, category: PolicyCategory = 'policy') {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'policies', 'edit')) {
      throw new ForbiddenException('Missing permission: policies:edit');
    }
    const existing = await this.prisma.policyDocument.findUnique({ where: { id, category } });
    if (!existing) throw new NotFoundException('Policy not found');
    const row = await this.prisma.$transaction(async (tx) => {
      const row = await tx.policyDocument.update({
        where: { id, category },
        data: {
          title: dto.title,
          titleKm: dto.titleKm,
          version: dto.version,
          fileName: dto.fileName,
          target: dto.target,
          published: dto.published,
        },
      });
      if (row.published && (!existing.published || existing.target !== row.target)) {
        await this.notifications.recordForAudience(tx, 'policies', payload.sub, {
          title: category === 'legal' ? 'New legal document' : 'New policy',
          message: row.title,
          messageKm: row.titleKm || row.title,
          link: category === 'legal' ? '/legal' : '/policies',
          dedupKey: `policies:${row.id}:${row.target}`,
        }, { departmentId: row.target === 'all' ? undefined : row.target });
      }
      return row;
    });
    return this.map(row);
  }

  async acknowledge(id: string, payload: JwtPayload, category: PolicyCategory = 'policy') {
    if (!payload.employeeId) {
      throw new BadRequestException('User is not linked to an employee');
    }
    const user = this.toCurrentUser(payload);
    if (!can(user, 'policies', 'view')) {
      throw new ForbiddenException('Missing permission: policies:view');
    }
    const policy = await this.prisma.policyDocument.findUnique({ where: { id, category } });
    if (!policy || !policy.published ||
        (policy.target !== 'all' && policy.target !== user.departmentId)) {
      throw new NotFoundException('Published policy not found');
    }
    const ack = await this.prisma.policyAcknowledgement.upsert({
      where: {
        policyId_employeeId: {
          policyId: id,
          employeeId: payload.employeeId,
        },
      },
      create: {
        policyId: id,
        employeeId: payload.employeeId,
      },
      update: {},
    });
    return {
      id: ack.id,
      policyId: ack.policyId,
      employeeId: ack.employeeId,
      acknowledgedAt: ack.acknowledgedAt.toISOString(),
    };
  }
}
