import { can, filterByScope, getScope, hasRole } from './can';
import {
  AP_FUNCTION_MODULES,
  FINANCE_FUNCTION_MODULES,
  ROLE_PERMISSIONS,
} from './matrix';
import { reportingTeamIds } from './reporting-team';
import type { Action, AppRole, CurrentUser, Module, Scope } from './types';

// Demo users hold their job role plus `employee`, so test the combination.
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

const WRITES: Action[] = ['create', 'edit', 'delete', 'approve'];
const MONEY: Module[] = [
  'finance',
  'accounts_payable',
  ...FINANCE_FUNCTION_MODULES,
  ...AP_FUNCTION_MODULES,
];

describe('role blueprint', () => {
  it('keeps the 428-grant authorization baseline', () => {
    const counts = Object.fromEntries(
      Object.entries(ROLE_PERMISSIONS).map(([role, perms]) => [role, perms.length]),
    );
    expect(counts).toEqual({
      employee: 41,
      manager: 53,
      hr: 104,
      finance_manager: 112,
      system_admin: 118,
    });
    expect(Object.values(counts).reduce((sum, n) => sum + n, 0)).toBe(428);
  });

  it.each<[string, CurrentUser, Module, Scope | null]>([
    ['hr', hr, 'employees', 'company'],
    ['hr', hr, 'payroll', 'company'],
    ['hr', hr, 'employee_relations', 'company'],
    ['hr', hr, 'roles', null],
    ['finance', finance, 'employees', 'company'],
    ['finance', finance, 'attendance', 'company'],
    ['finance', finance, 'overtime', 'company'],
    ['finance', finance, 'organization', 'company'],
    ['finance', finance, 'recruitment', null],
    ['finance', finance, 'employee_relations', null],
    ['finance', finance, 'roles', null],
    ['manager', manager, 'employees', 'team'],
    ['manager', manager, 'contracts', 'team'],
    ['manager', manager, 'probation', 'team'],
    ['manager', manager, 'payslip', 'own'],
    ['manager', manager, 'organization', null],
    ['manager', manager, 'recruitment', null],
    ['manager', manager, 'employee_relations', null],
    ['manager', manager, 'payroll', null],
    ['employee', employee, 'employees', 'own'],
    ['employee', employee, 'probation', 'own'],
    ['employee', employee, 'onboarding', 'own'],
    ['employee', employee, 'payslip', 'own'],
    ['employee', employee, 'organization', null],
    ['employee', employee, 'employee_relations', null],
    ['employee', employee, 'payroll', null],
  ])('%s: view scope of %3$s', (_role, user, module, scope) => {
    expect(getScope(user, module, 'view')).toBe(scope);
  });

  it('limits finance and AP to Finance and System Admin', () => {
    for (const mod of MONEY) {
      for (const user of [hr, manager, employee]) {
        expect(can(user, mod, 'view')).toBe(false);
      }
      expect(can(finance, mod, 'view')).toBe(true);
      expect(can(admin, mod, 'view')).toBe(true);
    }
    expect(can(finance, 'finance_ledger', 'edit')).toBe(true);
    expect(can(finance, 'ap_requests', 'approve')).toBe(true);
    expect(can(finance, 'finance', 'edit')).toBe(false);
    expect(can(admin, 'finance_ledger', 'approve')).toBe(true);
    expect(can(admin, 'ap_requests', 'approve')).toBe(true);
  });

  it('keeps HR payroll prepare/review, Finance payment edit, and MD approval', () => {
    expect(can(hr, 'payroll', 'create')).toBe(true);
    expect(can(hr, 'payroll', 'edit')).toBe(true);
    expect(can(hr, 'payroll', 'approve')).toBe(false);
    expect(can(hr, 'payroll', 'manage_settings')).toBe(false);
    expect(can(finance, 'payroll', 'create')).toBe(false);
    expect(can(finance, 'payroll', 'edit')).toBe(true);
    expect(can(finance, 'payroll', 'approve')).toBe(false);
    expect(can(admin, 'payroll', 'approve')).toBe(true);
    expect(can(admin, 'payroll', 'edit')).toBe(false);
    expect(can(admin, 'payroll', 'manage_settings')).toBe(true);
    expect(getScope(admin, 'profile', 'view')).toBe('own');
    expect(can(admin, 'employees', 'edit')).toBe(false);
  });

  it('keeps the audit log append-only, readable by System Admin only', () => {
    expect(can(admin, 'audit_log', 'view')).toBe(true);
    for (const action of WRITES) {
      expect(can(admin, 'audit_log', action)).toBe(false);
    }
    for (const user of [hr, finance, manager, employee]) {
      expect(can(user, 'audit_log', 'view')).toBe(false);
    }
  });

  it('filters rows to self and team', () => {
    const rows = ['emp-me', 'emp-report', 'emp-other'].map((employeeId) => ({
      employeeId,
    }));
    const ids = (user: CurrentUser) =>
      filterByScope(user, 'leave', 'view', rows).map((r) => r.employeeId);
    expect(ids(employee)).toEqual(['emp-me']);
    expect(ids(manager)).toEqual(['emp-me', 'emp-report']);
    expect(ids(hr)).toHaveLength(3);
  });

  it('does not let System Admin inherit HR, Manager, or Finance identity', () => {
    expect(hasRole(admin, 'system_admin')).toBe(true);
    expect(hasRole(admin, 'hr')).toBe(false);
    expect(hasRole(admin, 'manager')).toBe(false);
    expect(hasRole(admin, 'finance_manager')).toBe(false);
  });

  it('includes indirect reports and survives cycles', () => {
    const org = [
      { id: 'a', managerId: 'c' },
      { id: 'b', managerId: 'a' },
      { id: 'c', managerId: 'b' },
      { id: 'x', managerId: null },
    ];
    expect(reportingTeamIds(org, 'a')).toEqual(['b', 'c']);
    expect(reportingTeamIds(org, 'x')).toEqual([]);
  });
});
