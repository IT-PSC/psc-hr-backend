const DAY_MINUTES = 24 * 60;

export type PunchReminderKind = 'check_in' | 'check_out';

export function parseHhMmToMinutes(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function envOffsetMinutes(
  raw: string | undefined,
  fallback = 30,
): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.floor(n);
}

export function envFlag(raw: string | undefined): boolean {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  return value === '1' || value === 'true' || value === 'yes';
}

export function phnomPenhMinutesNow(now = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Phnom_Penh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

export function punchReminderKey(
  kind: PunchReminderKind,
  employeeId: string,
  date: string,
): string {
  return `${kind === 'check_out' ? 'punch-out' : 'punch-in'}:${employeeId}:${date}`;
}

export function punchAlertMinutes(input: {
  workStart?: string | null;
  workEnd?: string | null;
  checkInOffsetMin: number;
  checkOutOffsetMin: number;
  testNow: boolean;
  nowMin: number;
  checkInAlertAt?: string | null;
  checkOutAlertAt?: string | null;
}): { checkInAlertMin: number; checkOutAlertMin: number } {
  const startMin = parseHhMmToMinutes(input.workStart) ?? 8 * 60;
  const endMin = parseHhMmToMinutes(input.workEnd) ?? 17 * 60;
  const checkInOverride = parseHhMmToMinutes(input.checkInAlertAt);
  const checkOutOverride = parseHhMmToMinutes(input.checkOutAlertAt);
  return {
    checkInAlertMin: input.testNow
      ? input.nowMin
      : (checkInOverride ??
        ((startMin - input.checkInOffsetMin + DAY_MINUTES) % DAY_MINUTES)),
    checkOutAlertMin: input.testNow
      ? input.nowMin
      : (checkOutOverride ?? (endMin + input.checkOutOffsetMin) % DAY_MINUTES),
  };
}

export function duePunchReminderKinds(input: {
  nowMin: number;
  checkInAlertMin: number;
  checkOutAlertMin: number;
  checkIn?: Date | string | null;
  checkOut?: Date | string | null;
}): PunchReminderKind[] {
  const kinds: PunchReminderKind[] = [];
  if (input.nowMin >= input.checkInAlertMin && !input.checkIn) {
    kinds.push('check_in');
  }
  const onClock = Boolean(input.checkIn) && !input.checkOut;
  const neverPunched = !input.checkIn;
  if (
    input.nowMin >= input.checkOutAlertMin &&
    (onClock || neverPunched) &&
    !input.checkOut
  ) {
    kinds.push('check_out');
  }
  return kinds;
}
