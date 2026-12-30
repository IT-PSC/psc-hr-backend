import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { JwtPayload } from '../../common/roles/types';
import { QueueService } from '../queue/queue.service';
import { resolveTelegramChatId } from '../notifications/telegram-chat';
import {
  EnqueueTelegramDto,
  TelegramOutboxQueryDto,
} from './dto/telegram.dto';

@Injectable()
export class IntegrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueueService,
  ) {}

  async health() {
    const [queued, sent, failed, skipped] = await Promise.all([
      this.prisma.telegramOutbox.count({ where: { status: 'queued' } }),
      this.prisma.telegramOutbox.count({ where: { status: 'sent' } }),
      this.prisma.telegramOutbox.count({ where: { status: 'failed' } }),
      this.prisma.telegramOutbox.count({ where: { status: 'skipped' } }),
    ]);
    return {
      status: 'ok',
      integrations: [
        {
          id: 'telegram',
          name: 'Telegram',
          status: 'outbox',
          outbox: { queued, sent, failed, skipped },
        },
      ],
    };
  }

  async connections() {
    const rows = await this.prisma.notificationPreference.findMany({
      where: { telegramEnabled: true },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            employeeId: true,
            employee: { select: { firstName: true, lastName: true } },
            roles: { select: { role: true } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    return {
      items: rows.map((row) => ({
        id: row.id,
        userId: row.userId,
        employeeId: row.user.employeeId,
        name: row.user.employee
          ? `${row.user.employee.firstName} ${row.user.employee.lastName}`
          : row.user.email,
        roles: row.user.roles.map((role) => role.role),
        telegramEnabled: row.telegramEnabled,
        telegramLinked: row.telegramLinked,
        updatedAt: row.updatedAt.toISOString(),
      })),
      status: 'ok' as const,
    };
  }

  async listOutbox(query: TelegramOutboxQueryDto) {
    const limit = query.limit ?? 50;
    const where: Prisma.TelegramOutboxWhereInput = {};
    if (query.status) where.status = query.status;
    const items = await this.prisma.telegramOutbox.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return {
      items: items.map((row) => this.mapOutbox(row)),
      status: 'ok' as const,
    };
  }

  async retry(id: string, payload: JwtPayload) {
    const row = await this.prisma.telegramOutbox.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Telegram message not found');
    const body = (row.payload ?? {}) as { message?: string; messageKm?: string };
    const message = typeof body.message === 'string' ? body.message : '';
    if (!message.trim()) {
      throw new BadRequestException('message is required');
    }
    const platform = await this.prisma.platformSettings.findUnique({
      where: { id: 'default' },
      select: { telegramChatId: true },
    });
    const recipient =
      row.recipient?.trim() ||
      resolveTelegramChatId(
        platform?.telegramChatId,
        process.env.TELEGRAM_DEFAULT_CHAT_ID,
      ).chatId ||
      undefined;
    await this.prisma.telegramOutbox.update({
      where: { id },
      data: { status: 'queued', error: null, sentAt: null, recipient },
    });
    const run = await this.queues.enqueueTelegram(
      message,
      recipient,
      typeof body.messageKm === 'string' ? body.messageKm : undefined,
      payload.employeeId ?? payload.sub,
      row.id,
    );
    const skipped = run.status === 'skipped';
    const updated = await this.prisma.telegramOutbox.update({
      where: { id },
      data: {
        jobRunId: run.id,
        status: skipped ? 'skipped' : 'queued',
        error: skipped ? 'redis-disabled' : null,
      },
    });
    return this.mapOutbox(updated);
  }

  async remove(id: string) {
    const row = await this.prisma.telegramOutbox.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Telegram message not found');
    await this.prisma.telegramOutbox.delete({ where: { id } });
    return { ok: true };
  }

  async enqueue(dto: EnqueueTelegramDto, payload: JwtPayload) {
    const message =
      dto.message ??
      (typeof dto.payload?.message === 'string' ? dto.payload.message : '');
    if (!message.trim()) {
      throw new BadRequestException('message is required');
    }
    const platform = await this.prisma.platformSettings.findUnique({
      where: { id: 'default' },
      select: { telegramChatId: true },
    });
    const recipient =
      dto.recipient?.trim() ||
      resolveTelegramChatId(
        platform?.telegramChatId,
        process.env.TELEGRAM_DEFAULT_CHAT_ID,
      ).chatId ||
      undefined;
    const body: Prisma.InputJsonValue = {
      ...(dto.payload ?? {}),
      message,
      messageKm: dto.messageKm,
      eventType: dto.eventType,
    };
    const row = await this.prisma.telegramOutbox.create({
      data: {
        channel: 'telegram',
        eventType: dto.eventType,
        recipient,
        payload: body,
        status: 'queued',
      },
    });
    const run = await this.queues.enqueueTelegram(
      message,
      recipient,
      dto.messageKm,
      payload.employeeId ?? payload.sub,
      row.id,
    );
    const skipped = run.status === 'skipped';
    const updated = await this.prisma.telegramOutbox.update({
      where: { id: row.id },
      data: {
        jobRunId: run.id,
        status: skipped ? 'skipped' : 'queued',
        error: skipped ? 'redis-disabled' : null,
      },
    });
    return this.mapOutbox(updated);
  }

  private mapOutbox(row: {
    id: string;
    channel: string;
    eventType: string;
    recipient: string | null;
    payload: Prisma.JsonValue | null;
    status: string;
    error: string | null;
    jobRunId: string | null;
    createdAt: Date;
    sentAt: Date | null;
  }) {
    return {
      id: row.id,
      channel: row.channel,
      eventType: row.eventType,
      recipient: row.recipient ?? undefined,
      payload: row.payload ?? undefined,
      status: row.status,
      error: row.error ?? undefined,
      jobRunId: row.jobRunId ?? undefined,
      createdAt: row.createdAt.toISOString(),
      sentAt: row.sentAt?.toISOString(),
    };
  }
}
