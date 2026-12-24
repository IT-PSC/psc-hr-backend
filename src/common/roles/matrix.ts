// NOTE: Backend must enforce all permissions again. Frontend checks are UX only, not security.

import type { Action, Module, Permission, Role, Scope } from './types'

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

function functionPerms(
  modules: Module[],
  actions: Action[],
  scope: Scope,
): Permission[] {
  const out: Permission[] = []
  for (const module of modules) {
    for (const action of actions) {
      out.push(p(module, action, scope))
    }
  }
  return out
}

const FINANCE_ACTIONS: Action[] = ['view', 'create', 'edit', 'approve', 'export']
const AP_ACTIONS: Action[] = ['view', 'create', 'edit', 'approve', 'export']

const SCOPE_RANK: Record<import('./types').Scope, number> = {
  own: 1,
  team: 2,
  department: 3,
  company: 4,
}

export function scopeRank(scope: import('./types').Scope): number {
  return SCOPE_RANK[scope]
}

/** Keep widest scope when the same module+action appears more than once. */
function mergePerms(...lists: Permission[][]): Permission[] {
  const map = new Map<string, Permission>()
  for (const list of lists) {
    for (const perm of list) {
      const key = `${perm.module}:${perm.action}`
      const prev = map.get(key)
      if (!prev || scopeRank(perm.scope) > scopeRank(prev.scope)) {
        map.set(key, { ...perm })
      }
    }
  }
  return [...map.values()]
}

const employeePerms: Permission[] = [
  p('dashboard', 'view', 'own'),
  p('employees', 'view', 'own'),
  p('profile', 'view', 'own'),
  p('profile', 'edit', 'own'),
  p('attendance', 'view', 'own'),
  p('attendance', 'create', 'own'),
  p('timesheet', 'view', 'own'),
  p('overtime', 'create', 'own'),
  p('overtime', 'view', 'own'),
  p('leave', 'create', 'own'),
  p('leave', 'view', 'own'),
  p('roster', 'view', 'own'),
  p('team_calendar', 'view', 'company'),
  p('payslip', 'view', 'own'),
  p('contracts', 'view', 'own'),
  p('documents', 'view', 'own'),
  p('probation', 'view', 'own'),
  p('performance', 'view', 'own'),
  p('performance', 'edit', 'own'),
  p('training', 'view', 'own'),
  p('training', 'create', 'own'),
  p('benefits', 'view', 'own'),
  p('assets', 'view', 'own'),
  p('helpdesk', 'create', 'own'),
  p('helpdesk', 'view', 'own'),
  p('announcements', 'view', 'own'),
  p('policies', 'view', 'own'),
  p('approvals', 'view', 'own'),
  p('approvals', 'create', 'own'),
  p('notifications', 'view', 'own'),
  p('notifications', 'edit', 'own'),
  p('letters', 'view', 'own'),
  p('letters', 'create', 'own'),
  p('recognition', 'view', 'own'),
  p('recognition', 'create', 'own'),
  p('surveys', 'view', 'own'),
  p('suggestions', 'view', 'own'),
  p('suggestions', 'create', 'own'),
  p('onboarding', 'view', 'own'),
  p('onboarding', 'edit', 'own'),
  p('resignation', 'create', 'own'),
  /** Personal Settings page (language/theme/privacy) — not company admin. */
  p('settings', 'view', 'own'),
]

const TEAM_VIEW_MODULES = new Set<Module>([
  'dashboard', 'employees', 'attendance', 'timesheet', 'leave', 'roster', 'probation',
  'approvals', 'overtime', 'performance', 'training', 'benefits', 'assets',
])

const managerPerms: Permission[] = [
  ...employeePerms.filter(({ module, action }) =>
    module !== 'contracts' && module !== 'settings' && module !== 'team_calendar' &&
    module !== 'onboarding' && module !== 'recognition' &&
    !(action === 'view' && TEAM_VIEW_MODULES.has(module)) &&
    !(action === 'edit' && module === 'performance') &&
    !(action === 'create' && module === 'leave'),
  ),
  p('dashboard', 'view', 'team'),
  p('employees', 'view', 'team'),
  p('contracts', 'view', 'team'),
  p('onboarding', 'view', 'team'),
  p('attendance', 'view', 'team'),
  p('attendance', 'approve', 'team'),
  p('timesheet', 'view', 'team'),
  p('timesheet', 'approve', 'team'),
  p('overtime', 'approve', 'team'),
  p('leave', 'view', 'team'),
  p('leave', 'create', 'team'),
  p('leave', 'approve', 'team'),
  p('roster', 'view', 'team'),
  p('roster', 'edit', 'team'),
  p('probation', 'view', 'team'),
  p('probation', 'edit', 'team'),
  p('performance', 'edit', 'team'),
  p('performance', 'approve', 'team'),
  p('training', 'approve', 'team'),
  p('reports', 'view', 'team'),
  p('reports', 'export', 'team'),
  p('approvals', 'view', 'team'),
  p('approvals', 'approve', 'team'),
  p('team_calendar', 'view', 'team'),
  p('overtime', 'view', 'team'),
  p('performance', 'view', 'team'),
  p('training', 'view', 'team'),
  p('recognition', 'view', 'team'),
  p('recognition', 'create', 'team'),
  p('benefits', 'view', 'team'),
  p('assets', 'view', 'team'),
]

const FINANCE_SELF_SERVICE_MODULES = new Set<Module>([
  'profile', 'leave', 'letters', 'settings', 'notifications', 'documents', 'approvals',
])

/** Finance Manager — ledger, A/P, payroll post/confirm (not company HR admin). */
const financeManagerPerms: Permission[] = [
  ...employeePerms.filter(({ module, action }) =>
    FINANCE_SELF_SERVICE_MODULES.has(module) &&
    (module !== 'leave' || action === 'create'),
  ),
  p('dashboard', 'view', 'company'),
  p('employees', 'view', 'company'),
  p('attendance', 'view', 'company'),
  p('leave', 'view', 'company'),
  p('overtime', 'view', 'company'),
  p('roster', 'view', 'company'),
  p('benefits', 'view', 'company'),
  p('assets', 'view', 'company'),
  p('payroll', 'view', 'company'),
  p('payroll', 'create', 'company'),
  p('payroll', 'edit', 'company'),
  // No payroll:approve — MD approval belongs to System Admin only
  p('payroll', 'export', 'company'),
  p('payslip', 'view', 'company'),
  p('finance', 'view', 'company'),
  p('finance', 'create', 'company'),
  p('finance', 'edit', 'company'),
  p('finance', 'approve', 'company'),
  p('finance', 'export', 'company'),
  ...functionPerms(FINANCE_FUNCTION_MODULES, FINANCE_ACTIONS, 'company'),
  p('accounts_payable', 'view', 'company'),
  p('accounts_payable', 'create', 'company'),
  p('accounts_payable', 'edit', 'company'),
  p('accounts_payable', 'approve', 'company'),
  p('accounts_payable', 'export', 'company'),
  ...functionPerms(AP_FUNCTION_MODULES, AP_ACTIONS, 'company'),
  p('approvals', 'view', 'company'),
  p('approvals', 'approve', 'company'),
  p('team_calendar', 'view', 'company'),
  p('contracts', 'view', 'company'),
  p('announcements', 'view', 'company'),
  p('policies', 'view', 'company'),
]

const hrPerms: Permission[] = [
  ...employeePerms,
  p('dashboard', 'view', 'company'),
  p('employees', 'view', 'company'),
  p('employees', 'create', 'company'),
  p('employees', 'edit', 'company'),
  p('employees', 'delete', 'company'),
  p('employees', 'export', 'company'),
  p('organization', 'view', 'company'),
  p('organization', 'create', 'company'),
  p('organization', 'edit', 'company'),
  p('organization', 'delete', 'company'),
  p('recruitment', 'view', 'company'),
  p('recruitment', 'create', 'company'),
  p('recruitment', 'edit', 'company'),
  p('onboarding', 'view', 'company'),
  p('onboarding', 'create', 'company'),
  p('onboarding', 'edit', 'company'),
  p('offboarding', 'view', 'company'),
  p('offboarding', 'edit', 'company'),
  p('attendance', 'view', 'company'),
  p('attendance', 'create', 'company'),
  p('attendance', 'edit', 'company'),
  p('attendance', 'approve', 'company'),
  p('attendance', 'manage_settings', 'company'),
  p('timesheet', 'view', 'company'),
  p('timesheet', 'edit', 'company'),
  p('overtime', 'view', 'company'),
  p('overtime', 'create', 'company'),
  p('overtime', 'approve', 'company'),
  p('leave', 'view', 'company'),
  p('leave', 'create', 'company'),
  p('leave', 'edit', 'company'),
  p('leave', 'approve', 'company'),
  p('roster', 'view', 'company'),
  p('roster', 'edit', 'company'),
  p('roster', 'create', 'company'),
  p('payroll', 'view', 'company'),
  p('payslip', 'view', 'company'),
  p('contracts', 'view', 'company'),
  p('contracts', 'create', 'company'),
  p('contracts', 'edit', 'company'),
  p('documents', 'view', 'company'),
  p('documents', 'create', 'company'),
  p('documents', 'edit', 'company'),
  p('documents', 'delete', 'company'),
  p('notifications', 'create', 'company'),
  p('notifications', 'edit', 'company'),
  p('notifications', 'manage_settings', 'company'),
  p('probation', 'view', 'company'),
  p('probation', 'edit', 'company'),
  p('performance', 'view', 'company'),
  p('performance', 'create', 'company'),
  p('performance', 'edit', 'company'),
  p('training', 'view', 'company'),
  p('training', 'create', 'company'),
  p('training', 'edit', 'company'),
  p('benefits', 'view', 'company'),
  p('benefits', 'edit', 'company'),
  p('assets', 'view', 'company'),
  p('assets', 'edit', 'company'),
  p('helpdesk', 'view', 'company'),
  p('helpdesk', 'edit', 'company'),
  p('announcements', 'view', 'company'),
  p('announcements', 'create', 'company'),
  p('announcements', 'edit', 'company'),
  p('policies', 'view', 'company'),
  p('policies', 'create', 'company'),
  p('policies', 'edit', 'company'),
  p('reports', 'view', 'company'),
  p('reports', 'export', 'company'),
  p('approvals', 'view', 'company'),
  p('approvals', 'create', 'company'),
  p('approvals', 'approve', 'company'),
  p('compliance', 'view', 'company'),
  p('compliance', 'edit', 'company'),
  p('compliance', 'export', 'company'),
  p('data_quality', 'view', 'company'),
  p('data_quality', 'export', 'company'),
  p('letters', 'view', 'company'),
  p('letters', 'create', 'company'),
  p('letters', 'approve', 'company'),
  p('letters', 'edit', 'company'),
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
  p('settings', 'manage_settings', 'company'),
  p('team_calendar', 'view', 'company'),
  p('employee_relations', 'view', 'company'),
  p('employee_relations', 'create', 'company'),
  p('employee_relations', 'edit', 'company'),
  p('employee_relations', 'delete', 'company'),
  p('employee_relations', 'export', 'company'),
]

/** Former CEO executive grants (company oversight + key approvals). */
const executivePerms: Permission[] = [
  p('dashboard', 'view', 'company'),
  p('employees', 'view', 'company'),
  p('organization', 'view', 'company'),
  p('attendance', 'view', 'company'),
  p('overtime', 'view', 'company'),
  p('leave', 'view', 'company'),
  p('leave', 'approve', 'company'),
  p('roster', 'view', 'company'),
  p('payroll', 'view', 'company'),
  p('payroll', 'approve', 'company'),
  p('payslip', 'view', 'company'),
  p('contracts', 'view', 'company'),
  p('documents', 'view', 'company'),
  p('probation', 'view', 'company'),
  p('recruitment', 'view', 'company'),
  p('recruitment', 'approve', 'company'),
  p('performance', 'view', 'company'),
  p('training', 'view', 'company'),
  p('announcements', 'view', 'company'),
  p('announcements', 'create', 'company'),
  p('policies', 'view', 'company'),
  p('reports', 'view', 'company'),
  p('reports', 'export', 'company'),
  p('approvals', 'view', 'company'),
  p('approvals', 'approve', 'company'),
  p('compliance', 'view', 'company'),
  p('data_quality', 'view', 'company'),
  p('recognition', 'view', 'company'),
  p('surveys', 'view', 'company'),
  p('surveys', 'export', 'company'),
  p('suggestions', 'view', 'company'),
  p('audit_log', 'view', 'company'),
  p('helpdesk', 'create', 'own'),
  p('helpdesk', 'view', 'own'),
  p('team_calendar', 'view', 'company'),
  p('employee_relations', 'view', 'company'),
  p('finance', 'view', 'company'),
  ...functionPerms(FINANCE_FUNCTION_MODULES, ['view'], 'company'),
  p('accounts_payable', 'view', 'company'),
  ...functionPerms(AP_FUNCTION_MODULES, ['view'], 'company'),
]

/** Platform admin grants (users / roles / settings). */
const platformAdminPerms: Permission[] = [
  p('users', 'view', 'company'),
  p('users', 'create', 'company'),
  p('users', 'edit', 'company'),
  p('users', 'delete', 'company'),
  p('roles', 'view', 'company'),
  p('roles', 'edit', 'company'),
  p('settings', 'view', 'company'),
  p('settings', 'manage_settings', 'company'),
  p('leave', 'manage_settings', 'company'),
  p('helpdesk', 'view', 'company'),
]

/**
 * System Admin: Employee + Manager + Finance Manager + HR + executive + platform.
 */
const systemAdminPerms: Permission[] = mergePerms(
  employeePerms,
  managerPerms,
  financeManagerPerms,
  hrPerms,
  executivePerms,
  platformAdminPerms,
  [p('employee_relations', 'view', 'own')],
)

export function restrictManagerPermissions(permissions: Permission[]): Permission[] {
  return permissions.flatMap((permission) => {
    const allowed = managerPerms.find(
      (grant) => grant.module === permission.module && grant.action === permission.action,
    )
    return allowed ? [{
      ...permission,
      scope: scopeRank(permission.scope) > scopeRank(allowed.scope) ? allowed.scope : permission.scope,
    }] : []
  })
}

function employeeSelfServicePermissions(permissions: Permission[]): Permission[] {
  return permissions
    .filter(({ module, action }) =>
      (module !== 'probation' || action === 'view') &&
      (module !== 'onboarding' || action === 'view') &&
      !(module === 'training' && action === 'create'),
    )
    .map((permission) =>
      permission.module === 'employees' || permission.module === 'team_calendar'
        ? { ...permission, scope: 'own' }
        : permission,
    )
}

/** Persisted Finance Manager overrides can narrow grants within the role. */
export function restrictFinanceManagerPermissions(permissions: Permission[]): Permission[] {
  return permissions.flatMap((permission) => {
    const allowed = financeManagerPerms.find(
      (grant) => grant.module === permission.module && grant.action === permission.action,
    )
    if (!allowed) return []
    return [{
      ...permission,
      scope: scopeRank(permission.scope) > scopeRank(allowed.scope)
        ? allowed.scope
        : permission.scope,
    }]
  })
}

export function restrictEmployeePermissions(permissions: Permission[]): Permission[] {
  const allowed = employeeSelfServicePermissions(employeePerms)
  return permissions.flatMap((permission) => {
    const grant = allowed.find(
      (candidate) => candidate.module === permission.module && candidate.action === permission.action,
    )
    return grant ? [{
      ...permission,
      scope: scopeRank(permission.scope) > scopeRank(grant.scope) ? grant.scope : permission.scope,
    }] : []
  })
}

export function restrictHrPermissions(permissions: Permission[]): Permission[] {
  return permissions.filter(({ module, action }) =>
    module !== 'finance' && !FINANCE_FUNCTION_MODULES.includes(module as typeof FINANCE_FUNCTION_MODULES[number]) &&
    module !== 'accounts_payable' && !AP_FUNCTION_MODULES.includes(module as typeof AP_FUNCTION_MODULES[number]) &&
    module !== 'audit_log' && module !== 'users' && module !== 'roles' &&
    ((module !== 'payroll' && module !== 'payslip') || action === 'view'),
  )
}

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  system_admin: systemAdminPerms,
  hr: hrPerms,
  finance_manager: financeManagerPerms,
  manager: managerPerms,
  employee: employeeSelfServicePermissions(employeePerms),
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

/**
 * Migrate persisted matrices: map stored permissions, falling back to defaults.
 * Also backfills any default grants whose module is missing from a saved role
 * (so new modules like `finance` appear without Reset permissions).
 */
export function migrateRolePermissions(
  raw: Record<string, Permission[]> | null | undefined,
): Record<Role, Permission[]> {
  const base = cloneDefaultRolePermissions()
  if (!raw || typeof raw !== 'object') return base
  for (const role of Object.keys(base) as Role[]) {
    if (Array.isArray(raw[role]) && raw[role].length > 0) {
      let saved = raw[role].map((perm) => ({ ...perm }))
      if (role === 'manager') {
        saved = restrictManagerPermissions(saved)
        for (const grant of managerPerms) {
          if (!saved.some((perm) => perm.module === grant.module && perm.action === grant.action)) {
            saved.push({ ...grant })
          }
        }
      }
      // Keep personal Settings for employee / manager / finance_manager
      if (
        role === 'employee' ||
        role === 'finance_manager'
      ) {
        if (
          !saved.some(
            (perm) =>
              perm.module === 'settings' && perm.action === 'view',
          )
        ) {
          saved.push(p('settings', 'view', 'own'))
        }
      }
      if (role === 'hr') saved = restrictHrPermissions(saved)
      if (role === 'finance_manager') {
        saved = restrictFinanceManagerPermissions(saved)
        for (const grant of financeManagerPerms) {
          if (!saved.some((perm) => perm.module === grant.module && perm.action === grant.action)) {
            saved.push({ ...grant })
          }
        }
      }
      const savedModules = new Set(saved.map((p) => p.module))
      for (const def of ROLE_PERMISSIONS[role]) {
        if (!savedModules.has(def.module)) {
          saved.push({ ...def })
        }
      }
      base[role] = role === 'employee' ? restrictEmployeePermissions(saved) : saved
    }
  }
  // Always ensure finance_manager exists even if older localStorage had no key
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

// System Administrators hold every module/action; the audit log stays append-only.
for (const group of MATRIX_MODULE_GROUPS) {
  for (const module of group.modules) {
    for (const action of MATRIX_ACTIONS) {
      if (module === 'audit_log' && action !== 'view') continue
      if (!systemAdminPerms.some((grant) => grant.module === module && grant.action === action)) {
        systemAdminPerms.push(p(module, action, 'company'))
      }
    }
  }
}
