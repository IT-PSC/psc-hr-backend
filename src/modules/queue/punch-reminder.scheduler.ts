import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { todayInPhnomPenh } from '../../common/dates';
import { QUEUE_PUNCH_REMINDERS } from './queue.constants';
import { QueueService } from './queue.service';
import {
  duePunchReminderKinds,
  envFlag,
  envOffsetMinutes,
  phnomPenhMinutesNow,
  punchAlertMinutes,
  punchReminderKey,
  type PunchReminderKind,
} from './punch-reminder-schedule';

@Injectable()
export class PunchReminderScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PunchReminderScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueueService,
  ) {}

  onModuleInit() {
    if ((process.env.REDIS_ENABLED ?? 'true').toLowerCase() === 'false') return;
    if (envFlag(process.env.PUNCH_REMINDERS_DISABLED)) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.enqueueDueReminders();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`punch reminder scan failed: ${message}`);
    } finally {
      this.running = false;
    }
  }

  private async enqueueDueReminders() {
    const date = todayInPhnomPenh();
    const nowMin = phnomPenhMinutesNow();
    const platform = await this.prisma.platformSettings.findUnique({
      where: { id: 'default' },
      select: {
        workStart: true,
        workEnd: true,
        punchCheckInAlertAt: true,
        punchCheckOutAlertAt: true,
        punchCheckInOffsetMin: true,
        punchCheckOutOffsetMin: true,
      },
    });
    const alerts = punchAlertMinutes({
      workStart: platform?.workStart,
      workEnd: platform?.workEnd,
      checkInOffsetMin:
        platform?.punchCheckInOffsetMin ??
        envOffsetMinutes(process.env.PUNCH_CHECKIN_OFFSET_MIN),
      checkOutOffsetMin:
        platform?.punchCheckOutOffsetMin ??
        envOffsetMinutes(process.env.PUNCH_CHECKOUT_OFFSET_MIN),
      testNow: envFlag(process.env.PUNCH_TEST_NOW),
      nowMin,
      checkInAlertAt:
        platform?.punchCheckInAlertAt || process.env.PUNCH_CHECKIN_ALERT_AT,
      checkOutAlertAt:
        platform?.punchCheckOutAlertAt || process.env.PUNCH_CHECKOUT_ALERT_AT,
    });

    const employees = await this.prisma.employee.findMany({
      where: {
        status: { not: 'resigned' },
        user: { active: true },
      },
      select: {
        id: true,
        attendanceDays: {
          where: { date },
          select: { checkIn: true, checkOut: true },
          take: 1,
        },
      },
    });

    for (const employee of employees) {
      const day = employee.attendanceDays[0];
      const kinds = duePunchReminderKinds({
        nowMin,
        checkInAlertMin: alerts.checkInAlertMin,
        checkOutAlertMin: alerts.checkOutAlertMin,
        checkIn: day?.checkIn,
        checkOut: day?.checkOut,
      });
      for (const kind of kinds) {
        await this.enqueueOnce(employee.id, kind, date);
      }
    }
  }

  private async enqueueOnce(
    employeeId: string,
    kind: PunchReminderKind,
    date: string,
  ) {
    const reminderKey = punchReminderKey(kind, employeeId, date);
    const existing = await this.prisma.jobRun.findFirst({
      where: {
        queue: QUEUE_PUNCH_REMINDERS,
        status: { in: ['queued', 'active', 'completed'] },
        payload: { path: ['reminderKey'], equals: reminderKey },
      },
      select: { id: true },
    });
    if (existing) return;
    await this.queues.enqueuePunchReminder(employeeId, kind, {
      date,
      reminderKey,
    });
  }
}
