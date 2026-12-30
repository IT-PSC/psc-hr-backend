import {
  normalizeTelegramBotUsername,
  resetTelegramBotUsernameCache,
  resolveTelegramBotUsername,
  telegramStartUrl,
} from './telegram-bot';

describe('telegram bot start link', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    resetTelegramBotUsernameCache();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    resetTelegramBotUsernameCache();
  });

  it('builds a t.me start link from a username', () => {
    expect(normalizeTelegramBotUsername('@PSC_Workplace_Bot')).toBe(
      'PSC_Workplace_Bot',
    );
    expect(telegramStartUrl('PSC_Workplace_Bot')).toBe(
      'https://t.me/PSC_Workplace_Bot?start=connect',
    );
    expect(telegramStartUrl('PSC_Workplace_Bot', 'abc123')).toBe(
      'https://t.me/PSC_Workplace_Bot?start=abc123',
    );
  });

  it('prefers TELEGRAM_BOT_USERNAME over getMe', async () => {
    global.fetch = jest.fn() as typeof fetch;
    await expect(
      resolveTelegramBotUsername('token', '@PSC_Workplace_Bot'),
    ).resolves.toBe('PSC_Workplace_Bot');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('reads the username from getMe when env is empty', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        result: { username: 'PSC_Workplace_Bot' },
      }),
    }) as typeof fetch;

    await expect(resolveTelegramBotUsername('token')).resolves.toBe(
      'PSC_Workplace_Bot',
    );
  });
});
