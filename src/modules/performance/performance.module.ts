import { Module } from '@nestjs/common';
import { PerformanceController } from './performance.controller';
import { PerformanceService } from './performance.service';

import { KpiController } from './kpi.controller';
import { KpiService } from './kpi.service';

@Module({
  controllers: [PerformanceController, KpiController],
  providers: [PerformanceService, KpiService],
})
export class PerformanceModule {}
