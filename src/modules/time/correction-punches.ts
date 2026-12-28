import { BadRequestException } from '@nestjs/common';
import { todayYmdPhnomPenh } from '../../common/time/phnom-penh';

const DAY_MS = 86_400_000;

function parsePunch(day: string, value: string): Date {
  const input = value.trim();
  const localTime = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;
  if (localTime.test(input)) {
    return new Date(`${day}T${input.length === 5 ? input + ':00' : input}+07:00`);
  }
  if (/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(input)) {
    const parsed = new Date(input);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  throw new BadRequestException('Enter valid check-in and check-out times');
}

export function correctionPunches(
  day: string,
  checkInTime: string,
  checkOutTime: string,
  checkOutNextDay?: boolean,
) {
  const date = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
    throw new BadRequestException('Enter a valid attendance date');
  }
  const nextDay = new Date(date.getTime() + DAY_MS).toISOString().slice(0, 10);
  const checkIn = parsePunch(day, checkInTime);
  const checkOut = parsePunch(checkOutNextDay ? nextDay : day, checkOutTime);
  const outDay = todayYmdPhnomPenh(checkOut);
  if (
    todayYmdPhnomPenh(checkIn) !== day ||
    (outDay !== day && outDay !== nextDay) ||
    (checkOutNextDay != null && outDay !== (checkOutNextDay ? nextDay : day)) ||
    checkOut <= checkIn ||
    checkOut.getTime() - checkIn.getTime() >= DAY_MS
  ) {
    throw new BadRequestException('Check-out must be after check-in and within 24 hours');
  }
  if (checkOut > new Date()) {
    throw new BadRequestException('Attendance corrections cannot include future punches');
  }
  return { date, checkIn, checkOut };
}
