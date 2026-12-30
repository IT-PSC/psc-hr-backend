import { daysBetween } from '../../common/dates';

export const COMPLIANCE_DUE_SOON_DAYS = 7;
export const COMPLIANCE_ALERT_DAYS = 30;

export type ComplianceRegisterStatus =
  | 'upcoming'
  | 'due'
  | 'overdue'
  | 'completed';

export type ComplianceGapStatus = 'overdue' | 'due' | 'upcoming';

/** Keep completed items as-is; otherwise follow the due date. */
export function deriveRegisterStatus(
  dueDate: string | null | undefined,
  current: string | null | undefined,
  today: string,
): ComplianceRegisterStatus {
  if (current === 'completed') return 'completed';
  if (!dueDate) {
    return current === 'due' || current === 'overdue' || current === 'upcoming'
      ? current
      : 'upcoming';
  }
  const days = daysBetween(today, dueDate.slice(0, 10));
  if (days < 0) return 'overdue';
  if (days <= COMPLIANCE_DUE_SOON_DAYS) return 'due';
  return 'upcoming';
}

export function gapStatusFromDays(days: number): ComplianceGapStatus {
  if (days < 0) return 'overdue';
  if (days <= COMPLIANCE_DUE_SOON_DAYS) return 'due';
  return 'upcoming';
}

export function daysLabel(days: number): string {
  if (days < 0) return `${Math.abs(days)} day(s) overdue`;
  if (days === 0) return 'due today';
  return `${days} day(s) left`;
}
