import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cert, initializeApp } from 'firebase-admin/app';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class NotificationPushService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationPushService.name);
  private messaging?: Messaging;

  constructor(private readonly prisma: PrismaService) {}

  get configured() {
    if ((process.env.FIREBASE_PUSH_ENABLED ?? 'true').toLowerCase() === 'false') return false;
    try {
      return Boolean(this.loadServiceAccount());
    } catch {
      return false;
    }
  }

  private loadServiceAccount(): Record<string, string> | null {
    const inline = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
    if (inline) return JSON.parse(inline) as Record<string, string>;
    const credentialsPath = process.env.FIREBASE_CREDENTIALS_PATH?.trim();
    if (!credentialsPath) return null;
    return JSON.parse(readFileSync(resolve(process.cwd(), credentialsPath), 'utf8')) as Record<string, string>;
  }

  private client(): Messaging {
    if (!this.configured) throw new ServiceUnavailableException('Firebase push is not configured');
    if (this.messaging) return this.messaging;
    try {
      const serviceAccount = this.loadServiceAccount();
      if (!serviceAccount) throw new Error('missing credentials');
      const credential = cert(serviceAccount);
      this.messaging = getMessaging(initializeApp({
        credential,
        projectId: serviceAccount.project_id ?? serviceAccount.projectId,
      }, 'notifications-push'));
      return this.messaging;
    } catch {
      throw new ServiceUnavailableException('Firebase push credentials are invalid');
    }
  }

  async register(userId: string, token: string) {
    this.client();
    await this.prisma.notificationPushDevice.upsert({
      where: { token },
      create: { token, userId },
      update: { userId },
    });
    // Deliver alerts that arrived before this browser registered.
    await this.prisma.notification.updateMany({
      where: {
        userId,
        read: false,
        dismissedAt: null,
        createdAt: { gte: new Date(Date.now() - 30 * 60_000) },
      },
      data: { pushAt: new Date(), pushAttempts: 0 },
    });
    this.kick();
    return { registered: true };
  }

  async remove(userId: string, token: string) {
    await this.prisma.notificationPushDevice.deleteMany({ where: { userId, token } });
    return { registered: false };
  }

  async test(userId: string, token: string) {
    const messaging = this.client();
    const device = await this.prisma.notificationPushDevice.findFirst({ where: { userId, token } });
    if (!device) throw new ForbiddenException('Register this browser before sending a test push');

    const now = new Date();
    const claimed = await this.prisma.notificationPushDevice.updateMany({
      where: { userId, token, OR: [{ lastTestAt: null }, { lastTestAt: { lt: new Date(now.valueOf() - 30_000) } }] },
      data: { lastTestAt: now },
    });
    if (!claimed.count) throw new HttpException('Wait 30 seconds before sending another test push', HttpStatus.TOO_MANY_REQUESTS);
    const response = await this.send(messaging, userId, [token], 'test', {
      tag: 'test',
      title: 'PSC HR',
      body: 'Web push is working on this browser.',
      actionUrl: '/notifications',
    });
    if (response === 'messaging/mismatched-credential') {
      throw new ServiceUnavailableException(
        'Firebase Cloud Messaging cannot send from this server. Enable the Firebase Cloud Messaging API for this project and grant the Admin service account permission to send messages, then retry.',
      );
    }
    if (response) throw new ServiceUnavailableException('Test push failed. Disable and enable browser push again, then retry.');
    return { sent: true };
  }

  private timer?: ReturnType<typeof setInterval>;
  private draining = false;

  onModuleInit() {
    if (this.configured) this.timer = setInterval(() => void this.drain(), 1_000);
    this.timer?.unref();
  }

  kick() {
    if (this.configured) void this.drain();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      const now = new Date();
      const lease = new Date(now.valueOf() + 60_000);
      // Claim committed events across instances before sending. Expired claims can be retried.
      const rows = await this.prisma.$queryRaw<{
        id: string;
        userId: string;
        pushAttempts: number;
        createdAt: Date;
      }[]>`
        WITH due AS (
          SELECT "id" FROM "Notification"
          WHERE "pushAt" <= ${now}
          ORDER BY "pushAt" LIMIT 50 FOR UPDATE SKIP LOCKED
        )
        UPDATE "Notification" n
        SET "pushAt" = ${lease}, "pushAttempts" = n."pushAttempts" + 1
        FROM due WHERE n."id" = due."id"
        RETURNING n."id", n."userId", n."pushAttempts", n."createdAt"
      `;
      const grouped = new Map<string, typeof rows>();
      for (const row of rows) {
        const pending = grouped.get(row.userId) ?? [];
        pending.push(row);
        grouped.set(row.userId, pending);
      }
      await Promise.all([...grouped].map(async ([userId, pending]) => {
        const error = await this.deliver(userId);
        const retryable = error === 'no-device' || error === 'messaging/mismatched-credential';
        if (retryable) {
          const retry = pending.filter((row) => Date.now() - new Date(row.createdAt).valueOf() < 30 * 60_000);
          const expired = pending.filter((row) => !retry.includes(row));
          if (retry.length) {
            await this.prisma.notification.updateMany({
              where: { id: { in: retry.map(({ id }) => id) }, pushAt: lease },
              data: { pushAt: new Date(Date.now() + (error === 'no-device' ? 5_000 : 30_000)) },
            });
          }
          if (expired.length) {
            await this.prisma.notification.updateMany({
              where: { id: { in: expired.map(({ id }) => id) }, pushAt: lease },
              data: { pushAt: null },
            });
          }
          return;
        }
        const complete = pending.filter((row) => !error || row.pushAttempts >= 3);
        if (complete.length) {
          await this.prisma.notification.updateMany({
            where: { id: { in: complete.map(({ id }) => id) }, pushAt: lease },
            data: { pushAt: null },
          });
        }
      }));
    } catch {
      this.logger.warn('Unable to process queued Firebase notifications');
    } finally {
      this.draining = false;
    }
  }

  private async deliver(userId: string) {
    try {
      const devices = await this.prisma.notificationPushDevice.findMany({
        where: { userId, user: { active: true } },
        orderBy: { updatedAt: 'desc' },
        take: 20,
        select: { token: true },
      });
      if (!devices.length) return 'no-device';
      const tokens = devices.map(({ token }) => token);
      const latest = await this.prisma.notification.findFirst({
        where: { userId, dismissedAt: null },
        orderBy: { createdAt: 'desc' },
        select: { id: true, title: true, message: true, link: true },
      });
      const error = await this.send(this.client(), userId, tokens, 'notification', {
        tag: 'inbox',
        notificationId: latest?.id ?? '',
        title: latest?.title || 'PSC HR',
        body: latest?.message || 'You have a new notification.',
        actionUrl: latest?.link || '/notifications',
      });
      return error === 'messaging/registration-token-not-registered' ? null : error;
    } catch {
      this.logger.warn('Unable to deliver Firebase push');
      return 'unknown';
    }
  }

  private async send(
    messaging: Messaging,
    userId: string,
    tokens: string[],
    kind: 'test' | 'notification',
    payload: Record<string, string> = {},
  ) {
    try {
      const data = Object.fromEntries(
        Object.entries({ kind, ...payload }).map(([key, value]) => [key, String(value ?? '')]),
      );
      const batch = await messaging.sendEachForMulticast({
        tokens,
        data,
        webpush: {
          headers: { Urgency: 'high' },
          fcmOptions: { link: data.actionUrl || '/notifications' },
        },
      });
      const expired = tokens.filter((_, index) =>
        batch.responses[index].error?.code === 'messaging/registration-token-not-registered',
      );
      if (expired.length) {
        await this.prisma.notificationPushDevice.deleteMany({ where: { userId, token: { in: expired } } });
      }
      const failed = batch.responses.find((response) => !response.success)?.error;
      if (failed?.code) this.logger.warn(`Firebase push rejected: ${failed.code}${failed.message ? ` (${failed.message})` : ''}`);
      return batch.successCount > 0 ? null : failed?.code ?? 'unknown';
    } catch {
      this.logger.warn('Firebase push request failed');
      return 'unknown';
    }
  }
}
