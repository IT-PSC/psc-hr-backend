import { can } from './can';
import type { CurrentUser, PermissionTarget } from './types';

/** True when the viewer may see personal/compensation fields for this employee. */
export function canViewEmployeePrivateData(
  user: CurrentUser,
  targetEmployeeId: string,
  target?: PermissionTarget,
): boolean {
  if (targetEmployeeId && targetEmployeeId === user.employeeId) return true;
  return can(user, 'employees', 'edit', {
    employeeId: targetEmployeeId,
    departmentId: target?.departmentId,
    managerId: target?.managerId,
  });
}

/** Redact PII/compensation for directory viewers. */
export function toDirectoryEmployeeRecord<T extends Record<string, unknown>>(
  emp: T,
): T {
  return {
    ...emp,
    phone: '',
    gender: 'other',
    dateOfBirth: null,
    nationality: '',
    idNumber: '',
    address: '',
    emergencyContact: null,
    baseSalary: null,
    allowances: null,
    deductions: null,
    bankAccount: null,
    bankName: null,
    nssfNumber: null,
    lastWorkingDay: null,
  };
}
