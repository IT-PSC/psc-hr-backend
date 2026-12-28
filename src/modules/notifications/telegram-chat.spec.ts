import { resolveTelegramChatId } from './telegram-chat';

describe('resolveTelegramChatId', () => {
  it('uses the HR/System Admin chat id when it is valid', () => {
    expect(resolveTelegramChatId('123456789', '1841150705')).toEqual({
      chatId: '123456789',
      source: 'admin',
    });
  });

  it('falls back to the env chat id when admin has not set one', () => {
    expect(resolveTelegramChatId(null, '1841150705')).toEqual({
      chatId: '1841150705',
      source: 'env',
    });
  });

  it('returns empty when neither source is a numeric chat id', () => {
    expect(resolveTelegramChatId('not-an-id', 'also-bad')).toEqual({
      chatId: null,
      source: null,
    });
  });
});
