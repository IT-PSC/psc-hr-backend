import { Module } from '@nestjs/common';
import { TimesheetModule } from '../timesheet/timesheet.module';
import { PayrollBatchesController } from './payroll-batches.controller';
import { PayrollBatchesService } from './payroll-batches.service';

@Module({
  imports: [TimesheetModule],
  controllers: [PayrollBatchesController],
  providers: [PayrollBatchesService],
})
export class PayrollBatchesModule {}
