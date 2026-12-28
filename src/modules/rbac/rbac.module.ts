import { Module } from '@nestjs/common';
import { PermissionSyncService } from '../../common/roles/permission-sync.service';
import { RbacController } from './rbac.controller';
import { RbacService } from './rbac.service';

@Module({
  controllers: [RbacController],
  providers: [RbacService, PermissionSyncService],
  exports: [PermissionSyncService],
})
export class RbacModule {}
