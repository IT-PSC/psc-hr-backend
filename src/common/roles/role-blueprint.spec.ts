import { can, filterByScope, getScope } from './can';
import { AP_FUNCTION_MODULES, FINANCE_FUNCTION_MODULES } from './matrix';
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
  it.each<[string, CurrentUser, Module, Scope | null]>([
    ['hr', hr, 'employees', 'company'],
    ['hr', hr, 'payroll', 'company'],
    ['hr', hr, 'employee_relations', 'company'],
    ['hr', hr, 'roles', null],
    ['finance', finance, 'employees', 'company'],
    ['finance', finance, 'attendance', 'company'],
    ['finance', finance, 'overtime', 'company'],
    ['finance', finance, 'organization', null],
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
      expect(can(finance, mod, 'edit')).toBe(true);
      expect(can(admin, mod, 'approve')).toBe(true);
    }
  });

  it('keeps payroll read-only for HR and MD approval with System Admin', () => {
    for (const action of WRITES) expect(can(hr, 'payroll', action)).toBe(false);
    expect(can(finance, 'payroll', 'edit')).toBe(true);
    expect(can(finance, 'payroll', 'approve')).toBe(false);
    expect(can(admin, 'payroll', 'approve')).toBe(true);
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
