import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { setPermissionsOverride } from './can';
import { migrateRolePermissions, ROLE_PERMISSIONS } from './matrix';
import type { Permission, Role } from './types';
import type { Action, Scope } from '@prisma/client';

const ROLES: Role[] = [
  'system_admin',
  'hr',
  'finance_manager',
  'manager',
  'employee',
];

@Injectable()
export class PermissionSyncService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.refresh();
  }

  async refresh() {
    try {
      const rows = await this.prisma.permissionGrant.findMany();
      if (!rows.length) {
        setPermissionsOverride(null);
        return;
      }
      const raw = {} as Record<string, Permission[]>;
      for (const role of ROLES) raw[role] = [];
      for (const row of rows) {
        const role = row.role as Role;
        if (!raw[role]) raw[role] = [];
        raw[role].push({
          module: row.module as Permission['module'],
          action: row.action as Permission['action'],
          scope: row.scope as Permission['scope'],
        });
      }
      const saKeys = new Set(
        (raw.system_admin ?? []).map((perm) => `${perm.module}:${perm.action}`),
      );
      const missingSa = ROLE_PERMISSIONS.system_admin.some(
        (perm) => !saKeys.has(`${perm.module}:${perm.action}`),
      );
      if (missingSa) {
        await this.prisma.$transaction([
          this.prisma.permissionGrant.deleteMany({ where: { role: 'system_admin' } }),
          this.prisma.permissionGrant.createMany({
            data: ROLE_PERMISSIONS.system_admin.map((perm) => ({
              role: 'system_admin' as const,
              module: perm.module,
              action: perm.action as Action,
              scope: perm.scope as Scope,
            })),
          }),
        ]);
        raw.system_admin = ROLE_PERMISSIONS.system_admin.map((perm) => ({ ...perm }));
      }
      setPermissionsOverride(migrateRolePermissions(raw));
    } catch {
      setPermissionsOverride(null);
    }
  }
}
