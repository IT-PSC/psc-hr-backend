import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createReadStream, existsSync, mkdirSync } from 'fs';
import { copyFile, unlink, writeFile } from 'fs/promises';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import { PrismaService } from '../../common/prisma/prisma.service';
import { can, hasCompanyScope } from '../../common/roles/can';
import type { CurrentUser, JwtPayload } from '../../common/roles/types';
import { CloudinaryService } from './cloudinary.service';

export type UploadedMulterFile = {
  originalname: string;
  mimetype: string;
  size: number;
  buffer?: Buffer;
  path?: string;
};

@Injectable()
export class FilesService {
  private readonly storageRoot: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly cloudinary: CloudinaryService,
  ) {
    this.storageRoot =
      this.config.get<string>('FILE_STORAGE_DIR') ??
      join(process.cwd(), 'uploads');
    if (!existsSync(this.storageRoot)) {
      mkdirSync(this.storageRoot, { recursive: true });
    }
  }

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
    employeeId: string | null;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    docType: string;
    visibility: string;
    uploadedById: string;
    expiryDate: Date | null;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      employeeId: row.employeeId ?? undefined,
      name: row.originalName,
      fileName: row.originalName,
      type: row.docType,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      visibility: row.visibility,
      uploadedBy: row.uploadedById,
      uploadedAt: row.createdAt.toISOString(),
      expiryDate: row.expiryDate?.toISOString().slice(0, 10) ?? null,
    };
  }

  private canViewRow(
    user: CurrentUser,
    payload: JwtPayload,
    row: {
      employeeId: string | null;
      visibility: string;
      uploadedById: string;
      docType: string;
    },
  ) {
    // Generated exports stay requester-only. HR document edit does not open another user's export.
    if (row.docType === 'export') {
      return (
        row.uploadedById === payload.sub && can(user, 'reports', 'export')
      );
    }

    const isOwnerEmployee =
      !!row.employeeId &&
      !!payload.employeeId &&
      row.employeeId === payload.employeeId;
    const isUploader = row.uploadedById === payload.sub;
    const hrOnly = row.visibility === 'hr_only';
    const target = row.employeeId ? { employeeId: row.employeeId } : undefined;

    // HR-only files stay with document editors. Owners without documents:edit
    // cannot list or download classified files on their own profile.
    if (hrOnly) {
      return can(user, 'documents', 'edit', target);
    }

    if (
      isOwnerEmployee &&
      can(user, 'documents', 'view', { employeeId: row.employeeId ?? undefined })
    ) {
      return true;
    }

    if (hasCompanyScope(user, 'documents', 'view')) return true;
    if (row.employeeId && can(user, 'documents', 'view', target)) return true;
    if (isUploader) return true;
    return can(user, 'documents', 'view') && !row.employeeId;
  }

  async list(payload: JwtPayload, employeeId?: string) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'documents', 'view')) {
      return { items: [] };
    }
    const companyWide = hasCompanyScope(user, 'documents', 'view');
    const rows = await this.prisma.storedFile.findMany({
      where: {
        deletedAt: null,
        ...(employeeId
          ? { employeeId }
          : companyWide
            ? {}
            : {
                OR: [
                  { employeeId: payload.employeeId ?? '__none__' },
                  { uploadedById: payload.sub },
                  { visibility: 'employee_visible', employeeId: payload.employeeId ?? '__none__' },
                ],
              }),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const items = rows
      .filter((r) => this.canViewRow(user, payload, r))
      .map((r) => this.map(r));
    return { items };
  }

  async getOne(id: string, payload: JwtPayload) {
    const row = await this.prisma.storedFile.findFirst({
      where: { id, deletedAt: null },
    });
    if (!row) throw new NotFoundException('File not found');
    const user = this.toCurrentUser(payload);
    if (!this.canViewRow(user, payload, row)) {
      throw new ForbiddenException('Cannot view this file');
    }
    return this.map(row);
  }

  async upload(
    payload: JwtPayload,
    file: UploadedMulterFile,
    meta: {
      employeeId?: string;
      docType?: string;
      visibility?: string;
      expiryDate?: string;
    },
  ) {
    const user = this.toCurrentUser(payload);
    if (!can(user, 'documents', 'create') && !can(user, 'documents', 'edit')) {
      // employees may upload own docs if they have view own — allow create for own
      const ownUpload =
        meta.employeeId &&
        payload.employeeId &&
        meta.employeeId === payload.employeeId;
      if (!ownUpload || !can(user, 'documents', 'view')) {
        throw new ForbiddenException('Missing permission: documents:create');
      }
    }

    const storedName = `${randomUUID()}-${file.originalname.replace(/[^\w.\-]+/g, '_')}`;
    const isImage = Boolean(file.mimetype?.startsWith('image/'));
    let storagePath: string;
    let sizeBytes = file.size;

    if (isImage && this.cloudinary.isEnabled() && file.buffer) {
      this.cloudinary.assertImage(file);
      const uploaded = await this.cloudinary.uploadImage(
        file.buffer,
        'psc-hr/documents',
      );
      storagePath = uploaded.secure_url;
      sizeBytes = uploaded.bytes ?? file.size;
    } else {
      const absPath = join(this.storageRoot, storedName);
      if (file.buffer) {
        await writeFile(absPath, file.buffer);
      } else if (file.path) {
        await copyFile(file.path, absPath);
        await unlink(file.path).catch(() => undefined);
      } else {
        throw new ForbiddenException('Empty upload');
      }
      storagePath = absPath;
    }

    const row = await this.prisma.storedFile.create({
      data: {
        employeeId: meta.employeeId,
        originalName: file.originalname,
        storedName,
        mimeType: file.mimetype || 'application/octet-stream',
        sizeBytes,
        storagePath,
        docType: meta.docType ?? 'other',
        visibility: meta.visibility ?? 'hr_only',
        uploadedById: payload.sub,
        expiryDate: meta.expiryDate ? new Date(meta.expiryDate) : null,
      },
    });
    return this.map(row);
  }

  async uploadImage(payload: JwtPayload, file: UploadedMulterFile) {
    const user = this.toCurrentUser(payload);
    const allowed =
      can(user, 'profile', 'edit') ||
      can(user, 'employees', 'create') ||
      can(user, 'employees', 'edit');
    if (!allowed) {
      throw new ForbiddenException('Missing permission to upload images');
    }
    this.cloudinary.assertImage(file);
    const uploaded = await this.cloudinary.uploadImage(
      file.buffer as Buffer,
      'psc-hr/avatars',
    );
    return {
      url: uploaded.secure_url,
      publicId: uploaded.public_id,
      width: uploaded.width,
      height: uploaded.height,
      bytes: uploaded.bytes,
      uploadedBy: payload.sub,
    };
  }

  /** Write a generated buffer (exports worker). */
  async storeGenerated(input: {
    originalName: string;
    mimeType: string;
    buffer: Buffer;
    uploadedById: string;
    employeeId?: string;
    docType?: string;
    visibility?: string;
  }) {
    const storedName = `${randomUUID()}-${input.originalName.replace(/[^\w.\-]+/g, '_')}`;
    const absPath = join(this.storageRoot, storedName);
    await writeFile(absPath, input.buffer);
    const row = await this.prisma.storedFile.create({
      data: {
        employeeId: input.employeeId,
        originalName: input.originalName,
        storedName,
        mimeType: input.mimeType,
        sizeBytes: input.buffer.length,
        storagePath: absPath,
        docType: input.docType ?? 'other',
        visibility: input.visibility ?? 'hr_only',
        uploadedById: input.uploadedById,
      },
    });
    return this.map(row);
  }

  async openDownload(id: string, payload: JwtPayload) {
    const row = await this.prisma.storedFile.findFirst({
      where: { id, deletedAt: null },
    });
    if (!row) throw new NotFoundException('File not found');
    const user = this.toCurrentUser(payload);
    if (!this.canViewRow(user, payload, row)) {
      throw new ForbiddenException('Cannot download this file');
    }
    if (row.docType === 'export') {
      await this.prisma.auditLog.create({
        data: {
          module: 'reports',
          action: 'export_download',
          actorId: payload.employeeId ?? payload.sub,
          targetId: row.id,
          detail: row.originalName,
        },
      });
    }

    if (/^https?:\/\//i.test(row.storagePath)) {
      const remote = await fetch(row.storagePath);
      if (!remote.ok) {
        throw new NotFoundException('File bytes missing from remote storage');
      }
      const buffer = Buffer.from(await remote.arrayBuffer());
      return {
        stream: Readable.from(buffer),
        mimeType: row.mimeType,
        fileName: row.originalName,
      };
    }

    if (!existsSync(row.storagePath)) {
      throw new NotFoundException('File bytes missing on disk');
    }
    return {
      stream: createReadStream(row.storagePath),
      mimeType: row.mimeType,
      fileName: row.originalName,
    };
  }

  async softDelete(id: string, payload: JwtPayload) {
    const row = await this.prisma.storedFile.findFirst({
      where: { id, deletedAt: null },
    });
    if (!row) throw new NotFoundException('File not found');
    const user = this.toCurrentUser(payload);
    const isUploader = row.uploadedById === payload.sub;
    if (row.docType === 'export') {
      if (!isUploader || !can(user, 'reports', 'export')) {
        throw new ForbiddenException('Cannot delete this export');
      }
    } else if (
      !isUploader &&
      !can(user, 'documents', 'delete') &&
      !can(user, 'documents', 'edit')
    ) {
      throw new ForbiddenException('Missing permission: documents:delete');
    }
    await this.prisma.storedFile.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    if (/^https?:\/\//i.test(row.storagePath)) {
      await this.cloudinary.destroyByUrl(row.storagePath).catch(() => undefined);
    }
    return { id, deleted: true };
  }
}
