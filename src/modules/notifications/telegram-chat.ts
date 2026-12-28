import { isTelegramChatId } from './telegram-send';

export type TelegramChatIdSource = 'admin' | 'env';

export type ResolvedTelegramChatId = {
  chatId: string | null;
  source: TelegramChatIdSource | null;
};

/** Prefer the HR/System Admin company value, then TELEGRAM_DEFAULT_CHAT_ID. */
export function resolveTelegramChatId(
  adminChatId?: string | null,
  envChatId?: string | null,
): ResolvedTelegramChatId {
  const admin = adminChatId?.trim() ?? '';
  if (admin && isTelegramChatId(admin)) {
    return { chatId: admin, source: 'admin' };
  }
  const env = envChatId?.trim() ?? '';
  if (env && isTelegramChatId(env)) {
    return { chatId: env, source: 'env' };
  }
  return { chatId: null, source: null };
}
