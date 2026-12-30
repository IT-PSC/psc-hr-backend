const USERNAME_RE = /^[A-Za-z0-9_]{5,32}$/;
const CACHE_MS = 60 * 60 * 1000;

let cachedUsername: { value: string; at: number } | null = null;

export function normalizeTelegramBotUsername(
  value: string | null | undefined,
): string | null {
  const username = value?.trim().replace(/^@/, '') ?? '';
  return USERNAME_RE.test(username) ? username : null;
}

export function telegramStartUrl(
  username: string | null,
  payload = 'connect',
): string | null {
  if (!username) return null;
  const start = payload.trim() || 'connect';
  return `https://t.me/${username}?start=${encodeURIComponent(start)}`;
}

/** Public bot username only. Never return or log the bot token. */
export async function resolveTelegramBotUsername(
  token: string | undefined,
  envUsername?: string,
): Promise<string | null> {
  const fromEnv = normalizeTelegramBotUsername(envUsername);
  if (fromEnv) return fromEnv;

  const trimmed = token?.trim();
  if (!trimmed) return null;

  if (cachedUsername && Date.now() - cachedUsername.at < CACHE_MS) {
    return cachedUsername.value;
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${trimmed}/getMe`);
    const body = (await res.json()) as {
      ok?: boolean;
      result?: { username?: string };
    };
    const username = normalizeTelegramBotUsername(body.result?.username);
    if (!res.ok || !body.ok || !username) return null;
    cachedUsername = { value: username, at: Date.now() };
    return username;
  } catch {
    return null;
  }
}

export function resetTelegramBotUsernameCache(): void {
  cachedUsername = null;
}
