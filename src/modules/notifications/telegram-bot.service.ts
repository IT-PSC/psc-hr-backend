import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { todayInPhnomPenh } from '../../common/dates';
import { can } from '../../common/roles/can';
import { loadAuthUser } from '../auth/load-auth-user';
import { ApprovalsService } from '../approvals/approvals.service';
import { NotificationsService } from './notifications.service';
import {
  parseTelegramCommand,
  telegramHelpText,
  telegramRoleHint,
} from './telegram-commands';
import {
  answerTelegramCallback,
  sendTelegramMessage,
} from './telegram-send';
import { punchAlertMinutes } from '../queue/punch-reminder-schedule';

type TelegramUpdate = {
  update_id: number;
  message?: {
    text?: string;
    chat?: { id?: number | string };
  };
  callback_query?: {
    id: string;
    data?: string;
    message?: { chat?: { id?: number | string } };
  };
};

@Injectable()
export class TelegramBotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramBotService.name);
  private timer?: NodeJS.Timeout;
  private offset = 0;
  private running = false;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Inject(forwardRef(() => ApprovalsService))
    private readonly approvals: ApprovalsService,
  ) {}

  onModuleInit() {
    if ((process.env.TELEGRAM_BOT_POLL ?? 'true').toLowerCase() === 'false') {
      return;
    }
    if (!process.env.TELEGRAM_BOT_TOKEN?.trim()) return;
    this.timer = setInterval(() => void this.poll(), 2000);
    void this.poll();
  }

  onModuleDestroy() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  private token() {
    return process.env.TELEGRAM_BOT_TOKEN?.trim() ?? '';
  }

  private async poll() {
    if (this.running || this.stopped) return;
    const token = this.token();
    if (!token) return;
    this.running = true;
    try {
      const url = new URL(`https://api.telegram.org/bot${token}/getUpdates`);
      url.searchParams.set('timeout', '0');
      url.searchParams.set('offset', String(this.offset));
      const res = await fetch(url);
      const body = (await res.json()) as {
        ok?: boolean;
        result?: TelegramUpdate[];
      };
      if (!res.ok || !body.ok || !body.result?.length) return;
      for (const update of body.result) {
        this.offset = update.update_id + 1;
        await this.handleUpdate(update);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`telegram poll failed: ${message}`);
    } finally {
      this.running = false;
    }
  }

  private async handleUpdate(update: TelegramUpdate) {
    if (update.callback_query) {
      await this.handleCallback(update.callback_query);
      return;
    }
    const chatId = update.message?.chat?.id;
    if (chatId === undefined || chatId === null) return;
    const chat = String(chatId);
    const { command, arg } = parseTelegramCommand(update.message?.text);
    if (command === '/start') {
      await this.handleStart(chat, arg);
      return;
    }
    const userId = await this.userIdForChat(chat);
    if (!userId) {
      await this.reply(
        chat,
        'Open Settings in PSC HRM, tap Connect, then Start this bot.',
      );
      return;
    }
    if (command === '/help' || !command) {
      await this.replyHelp(chat, userId);
      return;
    }
    if (command === '/status') {
      await this.replyStatus(chat, userId);
      return;
    }
    if (command === '/alerts') {
      await this.replyAlerts(chat);
      return;
    }
    if (command === '/pending') {
      await this.replyPending(chat, userId);
      return;
    }
    if (command === '/telegram') {
      await this.replyTelegramAdmin(chat, userId);
      return;
    }
    await this.replyHelp(chat, userId);
  }

  private async handleStart(chatId: string, code: string) {
    if (!code || code === 'connect') {
      const linked = await this.userIdForChat(chatId);
      await this.reply(
        chatId,
        linked
          ? 'Telegram is linked. Send /help for commands for your role.'
          : 'Open Settings in PSC HRM, tap Connect, then Start this bot from that link.',
      );
      return;
    }
    const pref = await this.prisma.notificationPreference.findFirst({
      where: {
        telegramLinkCode: code,
        telegramLinkExpiresAt: { gt: new Date() },
      },
    });
    if (!pref) {
      await this.reply(
        chatId,
        'That connect link expired. Open Settings in PSC HRM and tap Connect again.',
      );
      return;
    }
    await this.prisma.notificationPreference.updateMany({
      where: {
        telegramChatId: chatId,
        telegramLinked: true,
        id: { not: pref.id },
      },
      data: { telegramLinked: false },
    });
    await this.prisma.notificationPreference.update({
      where: { id: pref.id },
      data: {
        telegramChatId: chatId,
        telegramLinked: true,
        telegramEnabled: true,
        telegramLinkCode: null,
        telegramLinkExpiresAt: null,
      },
    });
    await this.reply(
      chatId,
      'Telegram is linked to your PSC HRM account. Send /help for commands for your role.',
    );
  }

  private async userIdForChat(chatId: string) {
    const pref = await this.prisma.notificationPreference.findFirst({
      where: { telegramLinked: true, telegramChatId: chatId, telegramEnabled: true },
      select: { userId: true },
    });
    return pref?.userId ?? null;
  }

  private async reply(chatId: string, text: string, buttons?: { text: string; callback_data: string }[][]) {
    const token = this.token();
    if (!token) return;
    await sendTelegramMessage(token, chatId, text, buttons);
  }

  private async replyHelp(chatId: string, userId: string) {
    const payload = await loadAuthUser(this.prisma, userId);
    const user = this.notifications.toCurrentUser(payload);
    await this.reply(chatId, telegramHelpText(payload, telegramRoleHint(user)));
  }

  private async replyStatus(chatId: string, userId: string) {
    const payload = await loadAuthUser(this.prisma, userId);
    if (!payload.employeeId) {
      await this.reply(chatId, 'This account is not linked to an employee.');
      return;
    }
    const date = todayInPhnomPenh();
    const day = await this.prisma.attendanceDay.findFirst({
      where: { employeeId: payload.employeeId, date },
      select: { checkIn: true, checkOut: true, status: true },
    });
    const hhmm = (value: Date) =>
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Phnom_Penh',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(value);
    const checkIn = day?.checkIn ? hhmm(day.checkIn) : 'not yet';
    const checkOut = day?.checkOut ? hhmm(day.checkOut) : 'not yet';
    await this.reply(
      chatId,
      `Attendance ${date}\nCheck-in: ${checkIn}\nCheck-out: ${checkOut}\nStatus: ${day?.status ?? 'none'}`,
    );
  }

  private async replyAlerts(chatId: string) {
    const platform = await this.prisma.platformSettings.findUnique({
      where: { id: 'default' },
    });
    const alerts = punchAlertMinutes({
      workStart: platform?.workStart,
      workEnd: platform?.workEnd,
      checkInOffsetMin: platform?.punchCheckInOffsetMin ?? 30,
      checkOutOffsetMin: platform?.punchCheckOutOffsetMin ?? 30,
      testNow: false,
      nowMin: 0,
      checkInAlertAt: platform?.punchCheckInAlertAt,
      checkOutAlertAt: platform?.punchCheckOutAlertAt,
    });
    const fmt = (min: number) => {
      const safe = ((min % (24 * 60)) + 24 * 60) % (24 * 60);
      return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
    };
    await this.reply(
      chatId,
      [
        `Working hours: ${platform?.workStart ?? '08:00'}–${platform?.workEnd ?? '17:00'}`,
        `Check-in alert: ${fmt(alerts.checkInAlertMin)}`,
        `Check-out alert: ${fmt(alerts.checkOutAlertMin)}`,
      ].join('\n'),
    );
  }

  private async replyPending(chatId: string, userId: string) {
    const payload = await loadAuthUser(this.prisma, userId);
    const user = this.notifications.toCurrentUser(payload);
    if (!can(user, 'approvals', 'approve')) {
      await this.reply(chatId, 'Your role cannot decide approval requests.');
      return;
    }
    const listed = await this.approvals.list(payload);
    const pending = listed.items.filter((row) => {
      if (row.status !== 'pending') return false;
      const requesterId = row.requesterId;
      if (!requesterId || requesterId === payload.employeeId) return false;
      return can(user, 'approvals', 'approve', { employeeId: requesterId });
    });
    if (!pending.length) {
      await this.reply(chatId, 'No pending requests for your role.');
      return;
    }
    for (const row of pending.slice(0, 8)) {
      await this.reply(
        chatId,
        `${row.type}: ${row.summary ?? row.id}\nStatus: ${row.status}`,
        [[
          { text: 'Approve', callback_data: `appr:${row.id}` },
          { text: 'Reject', callback_data: `rej:${row.id}` },
        ]],
      );
    }
  }

  private async replyTelegramAdmin(chatId: string, userId: string) {
    const payload = await loadAuthUser(this.prisma, userId);
    const user = this.notifications.toCurrentUser(payload);
    if (!telegramRoleHint(user).isAdmin) {
      await this.reply(chatId, 'Only HR Admin or System Admin can view company Telegram status.');
      return;
    }
    const [enabled, linked, queued, failed] = await Promise.all([
      this.prisma.notificationPreference.count({ where: { telegramEnabled: true } }),
      this.prisma.notificationPreference.count({ where: { telegramLinked: true } }),
      this.prisma.telegramOutbox.count({ where: { status: 'queued' } }),
      this.prisma.telegramOutbox.count({ where: { status: 'failed' } }),
    ]);
    const assigned = await this.notifications.resolveAssignedTelegramChat();
    await this.reply(
      chatId,
      [
        `Company chat: ${assigned.chatId ?? 'not set'}`,
        `Enabled users: ${enabled}`,
        `Linked private chats: ${linked}`,
        `Outbox queued: ${queued}`,
        `Outbox failed: ${failed}`,
      ].join('\n'),
    );
  }

  private async handleCallback(query: NonNullable<TelegramUpdate['callback_query']>) {
    const token = this.token();
    const chatId = query.message?.chat?.id;
    if (!token || chatId === undefined || chatId === null) return;
    const chat = String(chatId);
    const userId = await this.userIdForChat(chat);
    const data = query.data ?? '';
    const approve = data.startsWith('appr:');
    const reject = data.startsWith('rej:');
    const id = data.slice(5);
    if (!userId || (!approve && !reject) || !id) {
      await answerTelegramCallback(token, query.id, 'This action is not available.');
      return;
    }
    try {
      const payload = await loadAuthUser(this.prisma, userId);
      if (approve) await this.approvals.approve(id, payload, 'Approved from Telegram');
      else await this.approvals.reject(id, payload, 'Rejected from Telegram');
      await answerTelegramCallback(token, query.id, approve ? 'Approved' : 'Rejected');
      await this.reply(chat, approve ? `Approved ${id}` : `Rejected ${id}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not decide this request';
      await answerTelegramCallback(token, query.id, message);
      await this.reply(chat, message);
    }
  }
}
