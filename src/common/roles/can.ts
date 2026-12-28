// NOTE: Backend must enforce all permissions again. Frontend checks are UX only, not security.

import {
  ROLE_PERMISSIONS,
  restrictEmployeePermissions,
  restrictFinanceManagerPermissions,
  restrictHrPermissions,
  restrictManagerPermissions,
  restrictSystemAdminPermissions,
  scopeRank,
} from './matrix'
import type {
  Action,
  CurrentUser,
  Module,
  Permission,
  PermissionTarget,
  Role,
  Scope,
} from './types'

/** Optional override — Settings matrix editor stores this in dataStore */
let permissionsOverride: Record<Role, Permission[]> | null = null

export function setPermissionsOverride(
  matrix: Record<Role, Permission[]> | null,
): void {
  permissionsOverride = matrix
}

/**
 * Active matrix with defaults filled for any missing role
 * (prevents View As falling through to System Admin grants).
 */
export function getActiveRolePermissions(): Record<Role, Permission[]> {
  if (!permissionsOverride) return ROLE_PERMISSIONS
  const out = { ...ROLE_PERMISSIONS } as Record<Role, Permission[]>
  for (const role of Object.keys(ROLE_PERMISSIONS) as Role[]) {
    const saved = permissionsOverride[role]
    if (Array.isArray(saved) && saved.length > 0) {
      let next = role === 'system_admin' ? restrictSystemAdminPermissions(saved)
        : role === 'manager' ? restrictManagerPermissions(saved)
        : role === 'hr' ? restrictHrPermissions(saved)
        : role === 'finance_manager' ? restrictFinanceManagerPermissions(saved)
        : restrictEmployeePermissions(saved)
      next = next.filter(({ module, action }) => module !== 'audit_log' || action === 'view')
      const savedModules = new Set(next.map((perm) => perm.module))
      for (const def of ROLE_PERMISSIONS[role]) {
        if (!savedModules.has(def.module)) next.push({ ...def })
      }
      out[role] = next.length > 0 ? next : ROLE_PERMISSIONS[role]
    }
  }
  return out
}

const VALID_ROLES: Role[] = [
  'system_admin',
  'hr',
  'finance_manager',
  'manager',
  'employee',
]

const ROLE_RANK: Record<Role, number> = {
  system_admin: 5,
  hr: 4,
  finance_manager: 3,
  manager: 2,
  employee: 1,
}

export function normalizeRole(raw?: string | null, fallback: Role = 'employee'): Role {
  if (!raw) return fallback
  const s = String(raw).toLowerCase().trim()
  if (s === 'ceo') return 'system_admin'
  if (s === 'finance' || s === 'fin_manager' || s === 'finance-manager') {
    return 'finance_manager'
  }
  if (VALID_ROLES.includes(s as Role)) return s as Role
  return fallback
}

export function normalizeRoles(
  roles?: string[] | null,
  fallback: Role = 'employee',
): Role[] {
  if (!roles || !Array.isArray(roles) || roles.length === 0) return [fallback]
  const out = roles.map((r) => normalizeRole(r, fallback))
  return [...new Set(out)]
}

export function primaryRole(roles: Role[]): Role {
  if (!roles || roles.length === 0) return 'employee'
  let best = roles[0]
  for (const r of roles) {
    if ((ROLE_RANK[r] ?? 0) > (ROLE_RANK[best] ?? 0)) {
      best = r
    }
  }
  return best
}

export function collectPermissions(roles: Role[]): Permission[] {
  const matrix = getActiveRolePermissions()
  const out: Permission[] = []
  const seen = new Set<Role>()
  for (const role of roles) {
    if (seen.has(role)) continue
    seen.add(role)
    const perms = matrix[role] ?? ROLE_PERMISSIONS[role] ?? []
    out.push(...perms)
  }
  if (!seen.has('employee')) {
    out.push(...(matrix.employee ?? ROLE_PERMISSIONS.employee))
  }
  return out
}

export function getScope(
  user: CurrentUser,
  module: Module,
  action: Action,
): Scope | null {
  // Append-only for everyone, readable by System Admin only
  if (module === 'audit_log') {
    return action === 'view' && user.roles.includes('system_admin')
      ? 'company'
      : null
  }
  const perms = collectPermissions(user.roles).filter(
    (p) => p.module === module && p.action === action,
  )
  if (perms.length === 0) return null
  let widest = perms[0].scope
  for (const p of perms) {
    if (scopeRank(p.scope) > scopeRank(widest)) widest = p.scope
  }
  return widest
}

function targetInScope(
  user: CurrentUser,
  scope: Scope,
  target?: PermissionTarget,
): boolean {
  if (scope === 'company') return true
  if (!target?.employeeId && !target?.departmentId) return true

  if (scope === 'own') {
    return !target.employeeId || target.employeeId === user.employeeId
  }

  if (scope === 'team') {
    if (!target.employeeId) return true
    if (target.employeeId === user.employeeId) return true
    if (user.teamIds?.includes(target.employeeId)) return true
    if (target.managerId === user.employeeId) return true
    return false
  }

  if (scope === 'department') {
    if (target.departmentId && user.departmentId) {
      return target.departmentId === user.departmentId
    }
    return true
  }

  return false
}

export function can(
  user: CurrentUser,
  module: Module,
  action: Action,
  target?: PermissionTarget,
): boolean {
  const scope = getScope(user, module, action)
  if (!scope) return false
  if (action === 'approve' && target?.employeeId && target.employeeId === user.employeeId) {
    return false
  }
  return targetInScope(user, scope, target)
}

/** Finance Manager without HR / System Admin: approvals are limited to finance types. */
export function isFinanceApproverOnly(user: CurrentUser): boolean {
  return (
    user.roles.includes('finance_manager') &&
    !user.roles.includes('hr') &&
    !user.roles.includes('system_admin')
  )
}

/** True only when the grant covers every row (master data, settings, final decisions). */
export function hasCompanyScope(
  user: CurrentUser,
  module: Module,
  action: Action,
): boolean {
  return getScope(user, module, action) === 'company'
}

function resolveEmployeeKey(item: {
  id?: string
  employeeId: string
}): string {
  if (item.employeeId.startsWith('emp-')) return item.employeeId
  if (item.id?.startsWith('emp-')) return item.id
  return item.employeeId
}

export function filterByScope<
  T extends {
    id?: string
    employeeId: string
    departmentId?: string
    managerId?: string | null
  },
>(user: CurrentUser, module: Module, action: Action, items: T[]): T[] {
  const scope = getScope(user, module, action)
  if (!scope) return []
  if (scope === 'company') return items
  return items.filter((item) =>
    targetInScope(user, scope, {
      employeeId: resolveEmployeeKey(item),
      departmentId: item.departmentId,
      managerId: item.managerId,
    }),
  )
}

/**
 * Salary / net-pay visibility.
 * - Own payslip: payslip:view on self
 * - Company aggregates (no target): company-scope payslip or payroll view
 * - Another employee: payslip:view with that target in scope
 */
export function canViewSalary(user: CurrentUser, targetEmployeeId?: string): boolean {
  if (targetEmployeeId && targetEmployeeId === user.employeeId) {
    return can(user, 'payslip', 'view', { employeeId: targetEmployeeId })
  }
  if (!targetEmployeeId) {
    const payslipScope = getScope(user, 'payslip', 'view')
    const payrollScope = getScope(user, 'payroll', 'view')
    return payslipScope === 'company' || payrollScope === 'company'
  }
  return can(user, 'payslip', 'view', { employeeId: targetEmployeeId })
}

export function canViewConfidentialDocs(
  user: CurrentUser,
  targetEmployeeId?: string,
): boolean {
  return can(
    user,
    'documents',
    'view',
    targetEmployeeId ? { employeeId: targetEmployeeId } : undefined,
  )
}

/**
 * Identity check. Authorization must use can()/getScope().
 * System Admin does not inherit HR, Manager, or Finance Manager.
 */
export function hasRole(user: CurrentUser, role: string): boolean {
  const want =
    role === 'ceo' || role === 'admin' ? 'system_admin' : role
  if (want === 'employee') {
    return user.roles.includes('employee')
  }
  return user.roles.includes(want as Role)
}

export function hasAnyRole(user: CurrentUser, roles: string[]): boolean {
  return roles.some((r) => hasRole(user, r))
}
