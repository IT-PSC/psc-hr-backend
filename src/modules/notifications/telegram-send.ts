export type TelegramSendResult =
  | { ok: true }
  | { ok: false; error: string };

export type TelegramInlineButton = {
  text: string;
  callback_data: string;
};

export async function sendTelegramMessage(
  token: string,
  chatId: string,
  text: string,
  buttons?: TelegramInlineButton[][],
): Promise<TelegramSendResult> {
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: text.slice(0, 4000),
      ...(buttons?.length
        ? { reply_markup: { inline_keyboard: buttons } }
        : {}),
    }),
  });
  const body = (await res.json()) as { ok?: boolean; description?: string };
  if (!res.ok || !body.ok) {
    return { ok: false, error: body.description ?? `HTTP ${res.status}` };
  }
  return { ok: true };
}

export async function answerTelegramCallback(
  token: string,
  callbackId: string,
  text?: string,
): Promise<void> {
  await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      callback_query_id: callbackId,
      ...(text ? { text: text.slice(0, 180) } : {}),
    }),
  }).catch(() => undefined);
}

export function isTelegramChatId(value: string): boolean {
  return /^-?\d{5,20}$/.test(value.trim());
}
