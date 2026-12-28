export type TelegramSendResult =
  | { ok: true }
  | { ok: false; error: string };

export async function sendTelegramMessage(
  token: string,
  chatId: string,
  text: string,
): Promise<TelegramSendResult> {
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: text.slice(0, 4000),
    }),
  });
  const body = (await res.json()) as { ok?: boolean; description?: string };
  if (!res.ok || !body.ok) {
    return { ok: false, error: body.description ?? `HTTP ${res.status}` };
  }
  return { ok: true };
}

export function isTelegramChatId(value: string): boolean {
  return /^-?\d{5,20}$/.test(value.trim());
}
