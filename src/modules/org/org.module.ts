import { Module } from '@nestjs/common';
import { ChartDraftsController } from './chart-drafts.controller';
import { OrgController } from './org.controller';
import { OrgService } from './org.service';

@Module({
  controllers: [OrgController, ChartDraftsController],
  providers: [OrgService],
})
export class OrgModule {}
