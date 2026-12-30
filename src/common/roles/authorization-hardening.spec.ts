import { can, canViewSalary } from './can';
import {
  canViewEmployeePrivateData,
  presentEmployeeRecord,
  redactProfileChangeFields,
} from './employee-directory-privacy';
import type { AppRole, CurrentUser } from './types';

const as = (role: AppRole, teamIds: string[] = []): CurrentUser => ({
  employeeId: 'emp-me',
  roles: role === 'employee' ? ['employee'] : [role, 'employee'],
  teamIds,
});

const admin = as('system_admin');
const hr = as('hr');
const finance = as('finance_manager');
const manager = as('manager', ['emp-report']);
const employee = as('employee');

const peer = {
  id: 'emp-report',
  email: 'report@psc.local',
  phone: '012',
  idNumber: 'ID-1',
  nssfNumber: 'NSSF-1',
  baseSalary: 800,
  allowances: 50,
  deductions: 10,
  bankAccount: 'ACC-1',
  bankName: 'ABA',
  relatedUser: { id: 'user-report', email: 'report@psc.local', active: true, roles: ['employee'] },
};

describe('authorization hardening field policy', () => {
  it('redacts manager team salary, bank, and identity fields', () => {
    expect(canViewSalary(manager, 'emp-report')).toBe(false);
    expect(canViewEmployeePrivateData(manager, 'emp-report')).toBe(false);
    const presented = presentEmployeeRecord(manager, peer, 'emp-report');
    expect(presented.baseSalary).toBeNull();
    expect(presented.bankAccount).toBeNull();
    expect(presented.idNumber).toBe('');
    expect(presented.phone).toBe('');
    expect(presented.email).toBe('');
    expect(presented.relatedUser).toBeNull();
  });

  it('lets finance see company payroll totals without peer HR identity fields', () => {
    expect(canViewSalary(finance)).toBe(true);
    expect(canViewSalary(finance, 'emp-report')).toBe(false);
    expect(canViewEmployeePrivateData(finance, 'emp-report')).toBe(false);
    const presented = presentEmployeeRecord(finance, peer, 'emp-report');
    expect(presented.baseSalary).toBeNull();
    expect(presented.bankAccount).toBeNull();
    expect(presented.idNumber).toBe('');
  });

  it('lets HR edit private employee fields and keeps employee self access', () => {
    expect(canViewEmployeePrivateData(hr, 'emp-report')).toBe(true);
    expect(presentEmployeeRecord(hr, peer, 'emp-report').idNumber).toBe('ID-1');
    expect(presentEmployeeRecord(hr, peer, 'emp-report').relatedUser).toEqual(peer.relatedUser);
    expect(
      presentEmployeeRecord(employee, { ...peer, id: 'emp-me' }, 'emp-me').bankAccount,
    ).toBe('ACC-1');
    expect(can(employee, 'employees', 'view', { employeeId: 'emp-report' })).toBe(
      false,
    );
  });

  it('keeps System Admin personal profile own and grants full operational CRUD', () => {
    expect(can(admin, 'profile', 'view', { employeeId: 'emp-report' })).toBe(false);
    expect(can(admin, 'leave', 'approve')).toBe(true);
    expect(can(admin, 'payroll', 'approve')).toBe(true);
    expect(can(admin, 'employees', 'edit')).toBe(true);
    expect(can(admin, 'documents', 'view')).toBe(true);
    expect(can(admin, 'documents', 'edit')).toBe(true);
    expect(can(hr, 'documents', 'edit')).toBe(true);
    expect(can(finance, 'documents', 'view', { employeeId: 'emp-report' })).toBe(
      false,
    );
  });

  it('redacts profile-change secrets for directory viewers', () => {
    const fields = {
      firstName: 'Ada',
      bankAccount: 'ACC-1',
      idNumber: 'ID-1',
    };
    expect(redactProfileChangeFields(manager, 'emp-report', fields)).toEqual({
      firstName: 'Ada',
    });
    expect(redactProfileChangeFields(hr, 'emp-report', fields)).toEqual(fields);
  });
});
