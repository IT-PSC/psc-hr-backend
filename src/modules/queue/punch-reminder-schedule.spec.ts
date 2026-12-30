import {
  duePunchReminderKinds,
  punchAlertMinutes,
  punchReminderKey,
} from './punch-reminder-schedule';

describe('punch reminder schedule', () => {
  it('alerts 30 minutes before start and after end', () => {
    expect(
      punchAlertMinutes({
        workStart: '08:00',
        workEnd: '17:00',
        checkInOffsetMin: 30,
        checkOutOffsetMin: 30,
        testNow: false,
        nowMin: 10 * 60,
      }),
    ).toEqual({ checkInAlertMin: 7 * 60 + 30, checkOutAlertMin: 17 * 60 + 30 });
  });

  it('uses an explicit alert clock when HR Admin sets one', () => {
    expect(
      punchAlertMinutes({
        workStart: '08:00',
        workEnd: '17:00',
        checkInOffsetMin: 30,
        checkOutOffsetMin: 30,
        testNow: false,
        nowMin: 10 * 60,
        checkInAlertAt: '07:15',
        checkOutAlertAt: '17:45',
      }),
    ).toEqual({ checkInAlertMin: 7 * 60 + 15, checkOutAlertMin: 17 * 60 + 45 });
  });

  it('sends check-in only when the employee has not punched in', () => {
    expect(
      duePunchReminderKinds({
        nowMin: 8 * 60,
        checkInAlertMin: 7 * 60 + 30,
        checkOutAlertMin: 17 * 60 + 30,
        checkIn: null,
        checkOut: null,
      }),
    ).toEqual(['check_in']);
  });

  it('sends check-out when the employee is still on the clock', () => {
    expect(
      duePunchReminderKinds({
        nowMin: 18 * 60,
        checkInAlertMin: 7 * 60 + 30,
        checkOutAlertMin: 17 * 60 + 30,
        checkIn: '2026-12-28T01:05:00.000Z',
        checkOut: null,
      }),
    ).toEqual(['check_out']);
  });

  it('builds a once-per-day reminder key', () => {
    expect(punchReminderKey('check_in', 'emp-10', '2026-12-28')).toBe(
      'punch-in:emp-10:2026-12-28',
    );
  });
});
