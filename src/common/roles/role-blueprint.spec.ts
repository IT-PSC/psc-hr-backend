import { can, filterByScope, getScope, hasRole, setPermissionsOverride } from './can';
import {
  AP_FUNCTION_MODULES,
  FINANCE_FUNCTION_MODULES,
  ROLE_PERMISSIONS,
  migrateRolePermissions,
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
  afterEach(() => {
    setPermissionsOverride(null);
  });

  it('keeps the full System Admin grant baseline', () => {
    const counts = Object.fromEntries(
      Object.entries(ROLE_PERMISSIONS).map(([role, perms]) => [role, perms.length]),
    );
    expect(counts).toEqual({
      employee: 42,
      manager: 53,
      hr: 104,
      finance_manager: 54,
      system_admin: 407,
    });
    expect(Object.values(counts).reduce((sum, n) => sum + n, 0)).toBe(660);
  });

  it.each<[string, CurrentUser, Module, Scope | null]>([
    ['hr', hr, 'employees', 'company'],
    ['hr', hr, 'payroll', 'company'],
    ['hr', hr, 'employee_relations', 'company'],
    ['hr', hr, 'roles', null],
    ['finance', finance, 'employees', 'own'],
    ['finance', finance, 'attendance', 'own'],
    ['finance', finance, 'overtime', 'own'],
    ['finance', finance, 'organization', null],
    ['finance', finance, 'recruitment', null],
    ['finance', finance, 'employee_relations', null],
    ['finance', finance, 'roles', null],
    ['finance', finance, 'payslip', 'own'],
    ['finance', finance, 'payroll', 'company'],
    ['finance', finance, 'finance_payroll', 'company'],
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

  it('limits accounting and AP to System Admin; Finance keeps employee payroll payment', () => {
    for (const mod of MONEY) {
      for (const user of [hr, manager, employee]) {
        expect(can(user, mod, 'view')).toBe(false);
      }
      expect(can(admin, mod, 'view')).toBe(true);
    }
    expect(can(finance, 'finance', 'view')).toBe(true);
    expect(can(finance, 'finance_payroll', 'view')).toBe(true);
    expect(can(finance, 'finance_payroll', 'edit')).toBe(true);
    expect(can(finance, 'finance_tax', 'view')).toBe(true);
    expect(can(finance, 'finance_reports', 'view')).toBe(true);
    expect(can(finance, 'finance_ledger', 'view')).toBe(false);
    expect(can(finance, 'finance_ledger', 'edit')).toBe(false);
    expect(can(finance, 'accounts_payable', 'view')).toBe(false);
    expect(can(finance, 'ap_requests', 'approve')).toBe(false);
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
    expect(can(admin, 'payroll', 'edit')).toBe(true);
    expect(can(admin, 'payroll', 'manage_settings')).toBe(true);
    expect(can(admin, 'attendance', 'manage_settings')).toBe(true);
    expect(can(admin, 'leave', 'manage_settings')).toBe(true);
    expect(getScope(admin, 'settings', 'manage_settings')).toBe('company');
    expect(getScope(admin, 'attendance', 'manage_settings')).toBe('company');
    expect(getScope(admin, 'leave', 'manage_settings')).toBe('company');
    expect(getScope(admin, 'payroll', 'manage_settings')).toBe('company');
    expect(getScope(admin, 'users', 'manage_settings')).toBe('company');
    expect(getScope(admin, 'roles', 'manage_settings')).toBe('company');
    expect(getScope(admin, 'profile', 'view')).toBe('own');
    expect(can(admin, 'employees', 'edit')).toBe(true);
    expect(can(admin, 'employees', 'create')).toBe(true);
    expect(can(admin, 'employees', 'delete')).toBe(true);
    expect(can(admin, 'leave', 'approve')).toBe(true);
    expect(can(admin, 'documents', 'edit')).toBe(true);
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

  it('lets System Admin grant audit log view to each role below it', () => {
    const saved = migrateRolePermissions({
      hr: [
        ...ROLE_PERMISSIONS.hr,
        { module: 'audit_log', action: 'view', scope: 'company' },
        { module: 'audit_log', action: 'edit', scope: 'company' },
      ],
      finance_manager: [
        ...ROLE_PERMISSIONS.finance_manager,
        { module: 'audit_log', action: 'view', scope: 'company' },
      ],
      manager: [
        ...ROLE_PERMISSIONS.manager,
        { module: 'audit_log', action: 'view', scope: 'company' },
      ],
      employee: [
        ...ROLE_PERMISSIONS.employee,
        { module: 'audit_log', action: 'view', scope: 'company' },
      ],
    });
    expect(saved.hr.some((perm) => perm.module === 'audit_log' && perm.action === 'view')).toBe(true);
    expect(saved.hr.some((perm) => perm.module === 'audit_log' && perm.action === 'edit')).toBe(false);
    setPermissionsOverride(saved);
    expect(can(hr, 'audit_log', 'view')).toBe(true);
    expect(can(hr, 'audit_log', 'edit')).toBe(false);
    expect(can(finance, 'audit_log', 'view')).toBe(true);
    expect(can(manager, 'audit_log', 'view')).toBe(true);
    expect(can(employee, 'audit_log', 'view')).toBe(true);
    setPermissionsOverride(null);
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

  it('keeps live grants saved for another role', () => {
    const saved = migrateRolePermissions({
      hr: [
        { module: 'employees', action: 'view', scope: 'company' },
        { module: 'finance', action: 'view', scope: 'company' },
      ],
    });
    expect(saved.hr.some((perm) => perm.module === 'employees' && perm.action === 'edit')).toBe(false);
    expect(saved.hr.some((perm) => perm.module === 'finance' && perm.action === 'view')).toBe(true);
    setPermissionsOverride(saved);
    expect(can(hr, 'employees', 'view')).toBe(true);
    expect(can(hr, 'employees', 'edit')).toBe(false);
    expect(can(hr, 'finance', 'view')).toBe(true);
    setPermissionsOverride(null);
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
