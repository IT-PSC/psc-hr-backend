import { parseTelegramCommand, telegramHelpText } from './telegram-commands';

describe('telegram conversation commands', () => {
  it('parses commands and bot username suffixes', () => {
    expect(parseTelegramCommand('/pending@PSC_Workplace_Bot')).toEqual({
      command: '/pending',
      arg: '',
    });
    expect(parseTelegramCommand('/start abc123')).toEqual({
      command: '/start',
      arg: 'abc123',
    });
  });

  it('shows approval and admin commands only for those roles', () => {
    const employee = telegramHelpText(
      {
        sub: 'u1',
        email: 'e@psc.local',
        employeeId: 'emp-10',
        roles: ['employee'],
      },
      { canApprove: false, isAdmin: false },
    );
    expect(employee).toContain('/status');
    expect(employee).not.toContain('/pending');
    expect(employee).not.toContain('/telegram');

    const hr = telegramHelpText(
      {
        sub: 'u2',
        email: 'h@psc.local',
        employeeId: 'emp-04',
        roles: ['hr', 'employee'],
      },
      { canApprove: true, isAdmin: true },
    );
    expect(hr).toContain('/pending');
    expect(hr).toContain('/telegram');
  });
});
