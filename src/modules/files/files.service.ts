import { NotificationsService } from '../notifications/notifications.service';
import {
  BadRequestException,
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

/** Multer defaults filename params to latin1, which turns UTF-8 names into mojibake. */
export function decodeUploadFileName(name?: string | null): string {
  if (!name) return '';
  if ([...name].some((ch) => (ch.codePointAt(0) ?? 0) > 0xff)) return name;
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  if (!decoded || decoded.includes('\uFFFD')) return name;
  if (Buffer.from(decoded, 'utf8').toString('latin1') !== name) return name;
  return decoded;
}

@Injectable()
export class FilesService {
  private readonly storageRoot: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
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
      name: decodeUploadFileName(row.originalName),
      fileName: decodeUploadFileName(row.originalName),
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
    // Policy and legal files are served through the policies module.
    if (row.docType === 'policy' || row.docType === 'legal') {
      return false;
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

    const originalName = decodeUploadFileName(file.originalname) || file.originalname;
    const storedName = `${randomUUID()}-${originalName.replace(/[^\w.\-]+/g, '_')}`;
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

    const row = await this.prisma.$transaction(async (tx) => {
      const row = await tx.storedFile.create({
        data: {
          employeeId: meta.employeeId,
          originalName,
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
      if (row.visibility === 'employee_visible') {
        await this.notifications.recordForEmployees(tx, [row.employeeId], payload.sub, {
          title: 'New employee document',
          message: 'Open your profile to view your documents.',
          link: '/profile?tab=documents',
        });
      }
      return row;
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

  assertPolicyFile(file: UploadedMulterFile) {
    const name = decodeUploadFileName(file.originalname).toLowerCase();
    const allowedExt = name.endsWith('.pdf') || name.endsWith('.doc') || name.endsWith('.docx');
    if (!allowedExt) {
      throw new BadRequestException('Upload a PDF or Word document (.pdf, .doc, .docx)');
    }
    if (!file.buffer && !file.path) {
      throw new BadRequestException('file is required');
    }
  }

  async storePolicyFile(
    payload: JwtPayload,
    file: UploadedMulterFile,
    docType: 'policy' | 'legal',
  ) {
    this.assertPolicyFile(file);
    const originalName = decodeUploadFileName(file.originalname) || file.originalname;
    const storedName = `${randomUUID()}-${originalName.replace(/[^\w.\-]+/g, '_')}`;
    const absPath = join(this.storageRoot, storedName);
    if (file.buffer) {
      await writeFile(absPath, file.buffer);
    } else if (file.path) {
      await copyFile(file.path, absPath);
      await unlink(file.path).catch(() => undefined);
    } else {
      throw new BadRequestException('Empty upload');
    }
    const mimeType =
      file.mimetype ||
      (originalName.toLowerCase().endsWith('.pdf')
        ? 'application/pdf'
        : 'application/octet-stream');
    const row = await this.prisma.storedFile.create({
      data: {
        originalName,
        storedName,
        mimeType,
        sizeBytes: file.size,
        storagePath: absPath,
        docType,
        visibility: 'hr_only',
        uploadedById: payload.sub,
      },
    });
    return this.map(row);
  }

  async openStoredFile(id: string) {
    const row = await this.prisma.storedFile.findFirst({
      where: { id, deletedAt: null },
    });
    if (!row) throw new NotFoundException('File not found');
    if (!existsSync(row.storagePath) && !/^https?:\/\//i.test(row.storagePath)) {
      throw new NotFoundException('File bytes missing on disk');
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
        fileName: decodeUploadFileName(row.originalName) || row.originalName,
      };
    }
    return {
      stream: createReadStream(row.storagePath),
      mimeType: row.mimeType,
      fileName: decodeUploadFileName(row.originalName) || row.originalName,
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
        fileName: decodeUploadFileName(row.originalName) || row.originalName,
      };
    }

    if (!existsSync(row.storagePath)) {
      throw new NotFoundException('File bytes missing on disk');
    }
    return {
      stream: createReadStream(row.storagePath),
      mimeType: row.mimeType,
      fileName: decodeUploadFileName(row.originalName) || row.originalName,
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
