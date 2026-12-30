import { Injectable, NotFoundException } from '@nestjs/common';
import { Action, AppRole, Scope } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  migrateRolePermissions,
  ROLE_PERMISSIONS,
  sanitizeRolePermissions,
} from '../../common/roles/matrix';
import { PermissionSyncService } from '../../common/roles/permission-sync.service';
import type {
  AppRole as RoleName,
  JwtPayload,
  Permission,
} from '../../common/roles/types';
import { PermissionItemDto } from './dto/rbac.dto';

const ROLES: RoleName[] = [
  'system_admin',
  'hr',
  'finance_manager',
  'manager',
  'employee',
];

@Injectable()
export class RbacService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissionSync: PermissionSyncService,
  ) {}

  async listRoles() {
    const grouped = await this.prisma.permissionGrant.groupBy({
      by: ['role'],
      _count: { _all: true },
    });
    const counts = new Map(grouped.map((row) => [row.role, row._count._all]));
    return ROLES.map((role) => {
      const dbCount = counts.get(role as AppRole) ?? 0;
      return {
        role,
        permissionCount: dbCount > 0 ? dbCount : (ROLE_PERMISSIONS[role]?.length ?? 0),
      };
    });
  }

  async permissionsForRole(role: string) {
    this.assertRole(role);
    const rows = await this.prisma.permissionGrant.findMany({
      where: { role: role as AppRole },
      orderBy: [{ module: 'asc' }, { action: 'asc' }],
    });
    const initialized = await this.prisma.permissionGrant.count();
    if (!initialized) return ROLE_PERMISSIONS[role as RoleName];
    return sanitizeRolePermissions(
      role as RoleName,
      rows.map((row) => this.toPermission(row)),
    );
  }

  async matrix() {
    const rows = await this.prisma.permissionGrant.findMany({
      orderBy: [{ module: 'asc' }, { action: 'asc' }],
    });
    const byRole = new Map<RoleName, Permission[]>();
    for (const row of rows) {
      const role = row.role as RoleName;
      const list = byRole.get(role) ?? [];
      list.push(this.toPermission(row));
      byRole.set(role, list);
    }
    if (!rows.length) return migrateRolePermissions(null);
    const raw = {} as Record<string, Permission[]>;
    for (const role of ROLES) raw[role] = byRole.get(role) ?? [];
    return migrateRolePermissions(raw);
  }

  async replacePermissions(
    role: string,
    items: PermissionItemDto[],
    actor: JwtPayload,
  ) {
    this.assertRole(role);
    const sanitized = sanitizeRolePermissions(
      role as RoleName,
      items.map((item) => ({
        module: item.module as Permission['module'],
        action: item.action,
        scope: item.scope,
      })),
    );
    const data = sanitized.map((item) => ({
      role: role as AppRole,
      module: item.module,
      action: item.action as Action,
      scope: item.scope as Scope,
    }));
    await this.prisma.$transaction([
      this.prisma.permissionGrant.deleteMany({ where: { role: role as AppRole } }),
      ...(data.length
        ? [this.prisma.permissionGrant.createMany({ data })]
        : []),
      this.prisma.auditLog.create({
        data: {
          module: 'roles',
          action: 'permissions_replaced',
          actorId: actor.employeeId ?? actor.sub,
          targetId: role,
          detail: data
            .map((g) => `${g.module}:${g.action}:${g.scope}`)
            .sort()
            .join(', '),
        },
      }),
    ]);
    await this.permissionSync.refresh();
    return data.map((row) => this.toPermission(row));
  }

  private assertRole(role: string): asserts role is RoleName {
    if (!ROLES.includes(role as RoleName)) {
      throw new NotFoundException(`Unknown role: ${role}`);
    }
  }

  private toPermission(row: {
    module: string;
    action: Action | Permission['action'];
    scope: Scope | Permission['scope'];
  }): Permission {
    return {
      module: row.module as Permission['module'],
      action: row.action as Permission['action'],
      scope: row.scope as Permission['scope'],
    };
  }
}
