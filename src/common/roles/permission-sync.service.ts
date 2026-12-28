import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { setPermissionsOverride } from './can';
import { migrateRolePermissions, ROLE_PERMISSIONS } from './matrix';
import type { Permission, Role } from './types';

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
      for (const role of ROLES) {
        if (!raw[role]?.length) raw[role] = ROLE_PERMISSIONS[role];
      }
      setPermissionsOverride(migrateRolePermissions(raw));
    } catch {
      setPermissionsOverride(null);
    }
  }
}
