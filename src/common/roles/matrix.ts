// NOTE: Backend must enforce all permissions again. Frontend checks are UX only, not security.

import type { Module, Permission, Role } from './types'

function p(module: Permission['module'], action: Permission['action'], scope: Permission['scope']): Permission {
  return { module, action, scope }
}

/** Finance tab/function modules (parent `finance` remains the section entry). */
export const FINANCE_FUNCTION_MODULES: Module[] = [
  'finance_ledger',
  'finance_ar',
  'finance_cashier',
  'finance_collections',
  'finance_wallets',
  'finance_payments',
  'finance_inventory',
  'finance_payroll',
  'finance_tax',
  'finance_reports',
  'finance_setup',
]

/** Accounts payable tab/function modules (parent `accounts_payable` remains the section entry). */
export const AP_FUNCTION_MODULES: Module[] = [
  'ap_inbox',
  'ap_requests',
  'ap_payments',
  'ap_ingredients',
  'ap_petty_cash',
  'ap_setup',
]

const SCOPE_RANK: Record<import('./types').Scope, number> = {
  own: 1,
  team: 2,
  department: 3,
  company: 4,
}

export function scopeRank(scope: import('./types').Scope): number {
  return SCOPE_RANK[scope]
}

/** Corrected default grants from PSC_HRM_Corrected_Role_Permission_and_Record_Rules.md */
const employeePerms: Permission[] = [
  p('dashboard', 'view', 'own'),
  p('employees', 'view', 'own'),
  p('profile', 'view', 'own'),
  p('profile', 'edit', 'own'),
  p('notifications', 'view', 'own'),
  p('notifications', 'edit', 'own'),
  p('onboarding', 'view', 'own'),
  p('offboarding', 'view', 'own'),
  p('probation', 'view', 'own'),
  p('contracts', 'view', 'own'),
  p('documents', 'view', 'own'),
  p('resignation', 'view', 'own'),
  p('resignation', 'create', 'own'),
  p('attendance', 'view', 'own'),
  p('attendance', 'create', 'own'),
  p('timesheet', 'view', 'own'),
  p('timesheet', 'create', 'own'),
  p('overtime', 'view', 'own'),
  p('overtime', 'create', 'own'),
  p('leave', 'view', 'own'),
  p('leave', 'create', 'own'),
  p('roster', 'view', 'own'),
  p('team_calendar', 'view', 'own'),
  p('payslip', 'view', 'own'),
  p('benefits', 'view', 'own'),
  p('assets', 'view', 'own'),
  p('performance', 'view', 'own'),
  p('performance', 'edit', 'own'),
  p('training', 'view', 'own'),
  p('recognition', 'view', 'own'),
  p('recognition', 'create', 'own'),
  p('surveys', 'view', 'own'),
  p('suggestions', 'view', 'own'),
  p('suggestions', 'create', 'own'),
  p('helpdesk', 'view', 'own'),
  p('helpdesk', 'create', 'own'),
  p('announcements', 'view', 'own'),
  p('policies', 'view', 'own'),
  p('letters', 'view', 'own'),
  p('letters', 'create', 'own'),
  p('approvals', 'view', 'own'),
  p('settings', 'view', 'own'),
]

const managerPerms: Permission[] = [
  p('dashboard', 'view', 'team'),
  p('employees', 'view', 'team'),
  p('profile', 'view', 'own'),
  p('profile', 'edit', 'own'),
  p('notifications', 'view', 'own'),
  p('notifications', 'edit', 'own'),
  p('onboarding', 'view', 'team'),
  p('offboarding', 'view', 'team'),
  p('probation', 'view', 'team'),
  p('probation', 'edit', 'team'),
  p('contracts', 'view', 'team'),
  p('documents', 'view', 'own'),
  p('resignation', 'view', 'team'),
  p('resignation', 'create', 'own'),
  p('attendance', 'view', 'team'),
  p('attendance', 'create', 'own'),
  p('attendance', 'approve', 'team'),
  p('timesheet', 'view', 'team'),
  p('timesheet', 'approve', 'team'),
  p('overtime', 'view', 'team'),
  p('overtime', 'create', 'own'),
  p('overtime', 'approve', 'team'),
  p('leave', 'view', 'team'),
  p('leave', 'create', 'own'),
  p('leave', 'approve', 'team'),
  p('roster', 'view', 'team'),
  p('roster', 'edit', 'team'),
  p('team_calendar', 'view', 'team'),
  p('payslip', 'view', 'own'),
  p('benefits', 'view', 'team'),
  p('assets', 'view', 'team'),
  p('performance', 'view', 'team'),
  p('performance', 'edit', 'team'),
  p('performance', 'approve', 'team'),
  p('training', 'view', 'team'),
  p('training', 'create', 'own'),
  p('training', 'approve', 'team'),
  p('recognition', 'view', 'team'),
  p('recognition', 'create', 'team'),
  p('surveys', 'view', 'own'),
  p('suggestions', 'view', 'own'),
  p('suggestions', 'create', 'own'),
  p('helpdesk', 'view', 'own'),
  p('helpdesk', 'create', 'own'),
  p('announcements', 'view', 'own'),
  p('policies', 'view', 'own'),
  p('letters', 'view', 'own'),
  p('letters', 'create', 'own'),
  p('approvals', 'view', 'team'),
  p('approvals', 'approve', 'team'),
  p('reports', 'view', 'team'),
  p('reports', 'export', 'team'),
  p('settings', 'view', 'own'),
]

const financeManagerPerms: Permission[] = [
  p('dashboard', 'view', 'company'),
  p('employees', 'view', 'company'),
  p('organization', 'view', 'company'),
  p('profile', 'view', 'own'),
  p('profile', 'edit', 'own'),
  p('notifications', 'view', 'own'),
  p('notifications', 'edit', 'own'),
  p('onboarding', 'view', 'own'),
  p('offboarding', 'view', 'own'),
  p('probation', 'view', 'own'),
  p('contracts', 'view', 'company'),
  p('documents', 'view', 'own'),
  p('resignation', 'view', 'own'),
  p('resignation', 'create', 'own'),
  p('attendance', 'view', 'company'),
  p('attendance', 'create', 'own'),
  p('timesheet', 'view', 'own'),
  p('overtime', 'view', 'company'),
  p('overtime', 'create', 'own'),
  p('leave', 'view', 'company'),
  p('leave', 'create', 'own'),
  p('roster', 'view', 'company'),
  p('team_calendar', 'view', 'company'),
  p('payroll', 'view', 'company'),
  p('payroll', 'edit', 'company'),
  p('payroll', 'export', 'company'),
  p('payslip', 'view', 'company'),
  p('benefits', 'view', 'company'),
  p('assets', 'view', 'company'),
  p('accounts_payable', 'view', 'company'),
  p('accounts_payable', 'export', 'company'),
  p('ap_inbox', 'view', 'company'),
  p('ap_inbox', 'edit', 'company'),
  p('ap_requests', 'view', 'company'),
  p('ap_requests', 'create', 'company'),
  p('ap_requests', 'edit', 'company'),
  p('ap_requests', 'approve', 'company'),
  p('ap_requests', 'export', 'company'),
  p('ap_payments', 'view', 'company'),
  p('ap_payments', 'create', 'company'),
  p('ap_payments', 'edit', 'company'),
  p('ap_payments', 'export', 'company'),
  p('ap_ingredients', 'view', 'company'),
  p('ap_ingredients', 'create', 'company'),
  p('ap_ingredients', 'edit', 'company'),
  p('ap_ingredients', 'export', 'company'),
  p('ap_petty_cash', 'view', 'company'),
  p('ap_petty_cash', 'create', 'company'),
  p('ap_petty_cash', 'edit', 'company'),
  p('ap_petty_cash', 'approve', 'company'),
  p('ap_petty_cash', 'export', 'company'),
  p('ap_setup', 'view', 'company'),
  p('ap_setup', 'manage_settings', 'company'),
  p('finance', 'view', 'company'),
  p('finance', 'export', 'company'),
  p('finance_ledger', 'view', 'company'),
  p('finance_ledger', 'create', 'company'),
  p('finance_ledger', 'edit', 'company'),
  p('finance_ledger', 'export', 'company'),
  p('finance_ar', 'view', 'company'),
  p('finance_ar', 'create', 'company'),
  p('finance_ar', 'edit', 'company'),
  p('finance_ar', 'export', 'company'),
  p('finance_cashier', 'view', 'company'),
  p('finance_cashier', 'create', 'company'),
  p('finance_cashier', 'edit', 'company'),
  p('finance_cashier', 'export', 'company'),
  p('finance_collections', 'view', 'company'),
  p('finance_collections', 'create', 'company'),
  p('finance_collections', 'edit', 'company'),
  p('finance_collections', 'export', 'company'),
  p('finance_wallets', 'view', 'company'),
  p('finance_wallets', 'create', 'company'),
  p('finance_wallets', 'edit', 'company'),
  p('finance_wallets', 'export', 'company'),
  p('finance_payments', 'view', 'company'),
  p('finance_payments', 'create', 'company'),
  p('finance_payments', 'edit', 'company'),
  p('finance_payments', 'export', 'company'),
  p('finance_inventory', 'view', 'company'),
  p('finance_inventory', 'create', 'company'),
  p('finance_inventory', 'edit', 'company'),
  p('finance_inventory', 'approve', 'company'),
  p('finance_inventory', 'export', 'company'),
  p('finance_payroll', 'view', 'company'),
  p('finance_payroll', 'edit', 'company'),
  p('finance_payroll', 'export', 'company'),
  p('finance_tax', 'view', 'company'),
  p('finance_tax', 'create', 'company'),
  p('finance_tax', 'edit', 'company'),
  p('finance_tax', 'export', 'company'),
  p('finance_reports', 'view', 'company'),
  p('finance_reports', 'export', 'company'),
  p('finance_setup', 'view', 'company'),
  p('finance_setup', 'manage_settings', 'company'),
  p('performance', 'view', 'own'),
  p('performance', 'edit', 'own'),
  p('training', 'view', 'own'),
  p('recognition', 'view', 'own'),
  p('recognition', 'create', 'own'),
  p('surveys', 'view', 'own'),
  p('suggestions', 'view', 'own'),
  p('suggestions', 'create', 'own'),
  p('helpdesk', 'view', 'own'),
  p('helpdesk', 'create', 'own'),
  p('announcements', 'view', 'own'),
  p('policies', 'view', 'own'),
  p('letters', 'view', 'own'),
  p('letters', 'create', 'own'),
  p('approvals', 'view', 'company'),
  p('approvals', 'approve', 'company'),
  p('settings', 'view', 'own'),
]

const hrPerms: Permission[] = [
  p('dashboard', 'view', 'company'),
  p('employees', 'view', 'company'),
  p('employees', 'create', 'company'),
  p('employees', 'edit', 'company'),
  p('employees', 'export', 'company'),
  p('organization', 'view', 'company'),
  p('organization', 'create', 'company'),
  p('organization', 'edit', 'company'),
  p('profile', 'view', 'own'),
  p('profile', 'edit', 'own'),
  p('notifications', 'view', 'own'),
  p('notifications', 'edit', 'own'),
  p('recruitment', 'view', 'company'),
  p('recruitment', 'create', 'company'),
  p('recruitment', 'edit', 'company'),
  p('recruitment', 'export', 'company'),
  p('onboarding', 'view', 'company'),
  p('onboarding', 'create', 'company'),
  p('onboarding', 'edit', 'company'),
  p('offboarding', 'view', 'company'),
  p('offboarding', 'create', 'company'),
  p('offboarding', 'edit', 'company'),
  p('probation', 'view', 'company'),
  p('probation', 'edit', 'company'),
  p('contracts', 'view', 'company'),
  p('contracts', 'create', 'company'),
  p('contracts', 'edit', 'company'),
  p('documents', 'view', 'company'),
  p('documents', 'create', 'company'),
  p('documents', 'edit', 'company'),
  p('documents', 'delete', 'company'),
  p('resignation', 'view', 'company'),
  p('resignation', 'create', 'own'),
  p('resignation', 'edit', 'company'),
  p('employee_relations', 'view', 'company'),
  p('employee_relations', 'create', 'company'),
  p('employee_relations', 'edit', 'company'),
  p('employee_relations', 'export', 'company'),
  p('attendance', 'view', 'company'),
  p('attendance', 'create', 'company'),
  p('attendance', 'edit', 'company'),
  p('attendance', 'approve', 'company'),
  p('attendance', 'manage_settings', 'company'),
  p('timesheet', 'view', 'company'),
  p('timesheet', 'edit', 'company'),
  p('overtime', 'view', 'company'),
  p('overtime', 'create', 'own'),
  p('overtime', 'approve', 'company'),
  p('leave', 'view', 'company'),
  p('leave', 'create', 'company'),
  p('leave', 'edit', 'company'),
  p('leave', 'approve', 'company'),
  p('roster', 'view', 'company'),
  p('roster', 'create', 'company'),
  p('roster', 'edit', 'company'),
  p('team_calendar', 'view', 'company'),
  p('payroll', 'view', 'company'),
  p('payroll', 'create', 'company'),
  p('payroll', 'edit', 'company'),
  p('payslip', 'view', 'company'),
  p('benefits', 'view', 'company'),
  p('benefits', 'edit', 'company'),
  p('assets', 'view', 'company'),
  p('assets', 'edit', 'company'),
  p('performance', 'view', 'company'),
  p('performance', 'create', 'company'),
  p('performance', 'edit', 'company'),
  p('training', 'view', 'company'),
  p('training', 'create', 'company'),
  p('training', 'edit', 'company'),
  p('recognition', 'view', 'company'),
  p('recognition', 'create', 'company'),
  p('recognition', 'edit', 'company'),
  p('surveys', 'view', 'company'),
  p('surveys', 'create', 'company'),
  p('surveys', 'edit', 'company'),
  p('surveys', 'export', 'company'),
  p('suggestions', 'view', 'company'),
  p('suggestions', 'create', 'company'),
  p('suggestions', 'edit', 'company'),
  p('helpdesk', 'view', 'company'),
  p('helpdesk', 'create', 'own'),
  p('helpdesk', 'edit', 'company'),
  p('announcements', 'view', 'company'),
  p('announcements', 'create', 'company'),
  p('announcements', 'edit', 'company'),
  p('policies', 'view', 'company'),
  p('policies', 'create', 'company'),
  p('policies', 'edit', 'company'),
  p('letters', 'view', 'company'),
  p('letters', 'create', 'company'),
  p('letters', 'edit', 'company'),
  p('letters', 'approve', 'company'),
  p('approvals', 'view', 'company'),
  p('approvals', 'approve', 'company'),
  p('reports', 'view', 'company'),
  p('reports', 'export', 'company'),
  p('compliance', 'view', 'company'),
  p('compliance', 'edit', 'company'),
  p('compliance', 'export', 'company'),
  p('data_quality', 'view', 'company'),
  p('data_quality', 'export', 'company'),
  p('settings', 'view', 'own'),
  p('settings', 'manage_settings', 'company'),
]

const systemAdminPerms: Permission[] = [
  p('dashboard', 'view', 'company'),
  p('employees', 'view', 'company'),
  p('employees', 'export', 'company'),
  p('organization', 'view', 'company'),
  p('organization', 'create', 'company'),
  p('organization', 'edit', 'company'),
  p('profile', 'view', 'own'),
  p('profile', 'edit', 'own'),
  p('notifications', 'view', 'own'),
  p('notifications', 'edit', 'own'),
  p('recruitment', 'view', 'company'),
  p('recruitment', 'approve', 'company'),
  p('onboarding', 'view', 'company'),
  p('offboarding', 'view', 'company'),
  p('offboarding', 'approve', 'company'),
  p('probation', 'view', 'company'),
  p('probation', 'approve', 'company'),
  p('contracts', 'view', 'company'),
  p('contracts', 'approve', 'company'),
  p('documents', 'view', 'company'),
  p('resignation', 'view', 'company'),
  p('resignation', 'create', 'own'),
  p('resignation', 'approve', 'company'),
  p('employee_relations', 'view', 'company'),
  p('employee_relations', 'approve', 'company'),
  p('attendance', 'view', 'company'),
  p('attendance', 'create', 'own'),
  p('timesheet', 'view', 'company'),
  p('overtime', 'view', 'company'),
  p('overtime', 'create', 'own'),
  p('leave', 'view', 'company'),
  p('leave', 'create', 'own'),
  p('roster', 'view', 'company'),
  p('team_calendar', 'view', 'company'),
  p('payroll', 'view', 'company'),
  p('payroll', 'approve', 'company'),
  p('payroll', 'manage_settings', 'company'),
  p('payslip', 'view', 'company'),
  p('benefits', 'view', 'company'),
  p('assets', 'view', 'company'),
  p('accounts_payable', 'view', 'company'),
  p('accounts_payable', 'export', 'company'),
  p('ap_inbox', 'view', 'company'),
  p('ap_requests', 'view', 'company'),
  p('ap_requests', 'approve', 'company'),
  p('ap_requests', 'export', 'company'),
  p('ap_payments', 'view', 'company'),
  p('ap_payments', 'export', 'company'),
  p('ap_ingredients', 'view', 'company'),
  p('ap_petty_cash', 'view', 'company'),
  p('ap_petty_cash', 'approve', 'company'),
  p('ap_petty_cash', 'export', 'company'),
  p('ap_setup', 'view', 'company'),
  p('ap_setup', 'manage_settings', 'company'),
  p('finance', 'view', 'company'),
  p('finance', 'export', 'company'),
  p('finance_ledger', 'view', 'company'),
  p('finance_ledger', 'approve', 'company'),
  p('finance_ledger', 'export', 'company'),
  p('finance_ar', 'view', 'company'),
  p('finance_ar', 'approve', 'company'),
  p('finance_ar', 'export', 'company'),
  p('finance_cashier', 'view', 'company'),
  p('finance_collections', 'view', 'company'),
  p('finance_wallets', 'view', 'company'),
  p('finance_wallets', 'approve', 'company'),
  p('finance_payments', 'view', 'company'),
  p('finance_payments', 'approve', 'company'),
  p('finance_payments', 'export', 'company'),
  p('finance_inventory', 'view', 'company'),
  p('finance_inventory', 'export', 'company'),
  p('finance_payroll', 'view', 'company'),
  p('finance_payroll', 'export', 'company'),
  p('finance_tax', 'view', 'company'),
  p('finance_tax', 'approve', 'company'),
  p('finance_tax', 'export', 'company'),
  p('finance_reports', 'view', 'company'),
  p('finance_reports', 'export', 'company'),
  p('finance_setup', 'view', 'company'),
  p('finance_setup', 'manage_settings', 'company'),
  p('performance', 'view', 'company'),
  p('performance', 'edit', 'own'),
  p('performance', 'approve', 'company'),
  p('training', 'view', 'company'),
  p('recognition', 'view', 'company'),
  p('recognition', 'create', 'own'),
  p('surveys', 'view', 'company'),
  p('suggestions', 'view', 'company'),
  p('suggestions', 'create', 'own'),
  p('helpdesk', 'view', 'company'),
  p('helpdesk', 'create', 'own'),
  p('helpdesk', 'edit', 'company'),
  p('announcements', 'view', 'company'),
  p('announcements', 'create', 'company'),
  p('announcements', 'edit', 'company'),
  p('policies', 'view', 'company'),
  p('policies', 'approve', 'company'),
  p('letters', 'view', 'company'),
  p('letters', 'create', 'own'),
  p('letters', 'approve', 'company'),
  p('approvals', 'view', 'company'),
  p('approvals', 'approve', 'company'),
  p('reports', 'view', 'company'),
  p('reports', 'export', 'company'),
  p('compliance', 'view', 'company'),
  p('compliance', 'approve', 'company'),
  p('compliance', 'export', 'company'),
  p('data_quality', 'view', 'company'),
  p('users', 'view', 'company'),
  p('users', 'create', 'company'),
  p('users', 'edit', 'company'),
  p('users', 'manage_settings', 'company'),
  p('roles', 'view', 'company'),
  p('roles', 'edit', 'company'),
  p('roles', 'manage_settings', 'company'),
  p('settings', 'view', 'company'),
  p('settings', 'manage_settings', 'company'),
  p('audit_log', 'view', 'company'),
]

function capPermissions(permissions: Permission[], allowed: Permission[]): Permission[] {
  return permissions.flatMap((permission) => {
    const grant = allowed.find(
      (candidate) => candidate.module === permission.module && candidate.action === permission.action,
    )
    if (!grant) return []
    return [{
      ...permission,
      scope: scopeRank(permission.scope) > scopeRank(grant.scope) ? grant.scope : permission.scope,
    }]
  })
}

export function restrictManagerPermissions(permissions: Permission[]): Permission[] {
  return capPermissions(permissions, managerPerms)
}

export function restrictFinanceManagerPermissions(permissions: Permission[]): Permission[] {
  return capPermissions(permissions, financeManagerPerms)
}

export function restrictEmployeePermissions(permissions: Permission[]): Permission[] {
  return capPermissions(permissions, employeePerms)
}

export function restrictHrPermissions(permissions: Permission[]): Permission[] {
  return capPermissions(permissions, hrPerms)
}

export function restrictSystemAdminPermissions(permissions: Permission[]): Permission[] {
  return capPermissions(permissions, systemAdminPerms).filter(
    ({ module, action }) => module !== 'audit_log' || action === 'view',
  )
}

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  system_admin: systemAdminPerms,
  hr: hrPerms,
  finance_manager: financeManagerPerms,
  manager: managerPerms,
  employee: employeePerms,
}

/** Deep-clone default matrix for store seed */
export function cloneDefaultRolePermissions(): Record<Role, Permission[]> {
  const roles = Object.keys(ROLE_PERMISSIONS) as Role[]
  const out = {} as Record<Role, Permission[]>
  for (const r of roles) {
    out[r] = ROLE_PERMISSIONS[r].map((perm) => ({ ...perm }))
  }
  return out
}

function restrictRolePermissions(role: Role, permissions: Permission[]): Permission[] {
  if (role === 'system_admin') return restrictSystemAdminPermissions(permissions)
  if (role === 'manager') return restrictManagerPermissions(permissions)
  if (role === 'hr') return restrictHrPermissions(permissions)
  if (role === 'finance_manager') return restrictFinanceManagerPermissions(permissions)
  return restrictEmployeePermissions(permissions)
}

/**
 * Migrate persisted matrices onto the approved ceiling.
 * Removed grants are not silently restored. Only modules absent from the saved
 * role are backfilled from the current defaults.
 */
export function migrateRolePermissions(
  raw: Record<string, Permission[]> | null | undefined,
): Record<Role, Permission[]> {
  const base = cloneDefaultRolePermissions()
  if (!raw || typeof raw !== 'object') return base
  for (const role of Object.keys(base) as Role[]) {
    if (Array.isArray(raw[role]) && raw[role].length > 0) {
      let saved = restrictRolePermissions(role, raw[role].map((perm) => ({ ...perm })))
      const savedModules = new Set(saved.map((perm) => perm.module))
      for (const def of ROLE_PERMISSIONS[role]) {
        if (!savedModules.has(def.module)) saved.push({ ...def })
      }
      base[role] = restrictRolePermissions(role, saved)
    }
  }
  if (!Array.isArray(raw.finance_manager) || raw.finance_manager.length === 0) {
    base.finance_manager = ROLE_PERMISSIONS.finance_manager.map((perm) => ({
      ...perm,
    }))
  }
  return base
}

/** Grouped modules for the Settings matrix editor (all app modules + Finance/A/P functions). */
export const MATRIX_MODULE_GROUPS: {
  id: string
  labelKey: string
  modules: Module[]
}[] = [
  {
    id: 'core',
    labelKey: 'settings.permGroup.core',
    modules: [
      'dashboard',
      'employees',
      'organization',
      'profile',
      'notifications',
    ],
  },
  {
    id: 'people',
    labelKey: 'settings.permGroup.people',
    modules: [
      'recruitment',
      'onboarding',
      'offboarding',
      'probation',
      'contracts',
      'documents',
      'resignation',
      'employee_relations',
    ],
  },
  {
    id: 'time',
    labelKey: 'settings.permGroup.time',
    modules: [
      'attendance',
      'timesheet',
      'overtime',
      'leave',
      'roster',
      'team_calendar',
    ],
  },
  {
    id: 'payroll',
    labelKey: 'settings.permGroup.payroll',
    modules: ['payroll', 'payslip', 'benefits', 'assets'],
  },
  {
    id: 'ap',
    labelKey: 'settings.permGroup.accountsPayable',
    modules: ['accounts_payable', ...AP_FUNCTION_MODULES],
  },
  {
    id: 'finance',
    labelKey: 'settings.permGroup.finance',
    modules: ['finance', ...FINANCE_FUNCTION_MODULES],
  },
  {
    id: 'talent',
    labelKey: 'settings.permGroup.talent',
    modules: [
      'performance',
      'training',
      'recognition',
      'surveys',
      'suggestions',
    ],
  },
  {
    id: 'comms',
    labelKey: 'settings.permGroup.comms',
    modules: [
      'helpdesk',
      'announcements',
      'policies',
      'letters',
      'approvals',
    ],
  },
  {
    id: 'admin',
    labelKey: 'settings.permGroup.admin',
    modules: [
      'reports',
      'compliance',
      'data_quality',
      'users',
      'roles',
      'settings',
      'audit_log',
    ],
  },
]

/** Flat list used by editors / validation */
export const MATRIX_MODULES: Module[] = MATRIX_MODULE_GROUPS.flatMap(
  (g) => g.modules,
)

export const MATRIX_ACTIONS: import('./types').Action[] = [
  'view',
  'create',
  'edit',
  'delete',
  'approve',
  'export',
  'manage_settings',
]

/** Sensitive grants that should warn when given broadly */
export function isSensitiveSystemAdminGrant(
  module: import('./types').Module,
  action: import('./types').Action,
): boolean {
  if (module === 'payroll' && (action === 'approve' || action === 'edit' || action === 'create')) {
    return true
  }
  if (module === 'payslip' && (action === 'view' || action === 'export')) return true
  if (
    (module === 'finance' || FINANCE_FUNCTION_MODULES.includes(module)) &&
    (action === 'approve' || action === 'edit' || action === 'create')
  ) {
    return true
  }
  return false
}

