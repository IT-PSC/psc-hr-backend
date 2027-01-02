import { can, canViewSalary } from './can';
import type { CurrentUser, PermissionTarget } from './types';

/** True when the viewer may see personal identity fields for this employee. */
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
    email: '',
    phone: '',
    gender: 'other',
    dateOfBirth: null,
    nationality: '',
    idNumber: '',
    passportNo: null,
    visaNo: null,
    workPermitNo: null,
    address: '',
    emergencyContact: null,
    baseSalary: null,
    allowances: null,
    deductions: null,
    bankAccount: null,
    bankName: null,
    nssfNumber: null,
    lastWorkingDay: null,
    relatedUser: null,
  };
}

/** Directory redaction with compensation restored only for authorized salary viewers. */
export function presentEmployeeRecord<T extends Record<string, unknown>>(
  user: CurrentUser,
  emp: T,
  targetEmployeeId: string,
  target?: PermissionTarget,
): T {
  if (canViewEmployeePrivateData(user, targetEmployeeId, target)) return emp;
  const redacted = toDirectoryEmployeeRecord(emp);
  if (!canViewSalary(user, targetEmployeeId)) return redacted;
  return {
    ...redacted,
    baseSalary: emp.baseSalary,
    allowances: emp.allowances,
    deductions: emp.deductions,
    bankAccount: emp.bankAccount,
    bankName: emp.bankName,
  };
}

const SENSITIVE_PROFILE_FIELDS = new Set([
  'bankAccount',
  'bankName',
  'idNumber',
  'passportNo',
  'visaNo',
  'workPermitNo',
  'nssfNumber',
  'address',
  'email',
  'phone',
  'gender',
  'nationality',
  'dateOfBirth',
]);

export function redactProfileChangeFields(
  user: CurrentUser,
  employeeId: string,
  fields: unknown,
  target?: PermissionTarget,
): unknown {
  if (canViewEmployeePrivateData(user, employeeId, target)) return fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields as Record<string, unknown>)) {
    if (SENSITIVE_PROFILE_FIELDS.has(key) || key.startsWith('emergency')) continue;
    out[key] = value;
  }
  return out;
}
