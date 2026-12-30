import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ComplianceController } from './compliance.controller';
import { ComplianceReminderScheduler } from './compliance-reminder.scheduler';
import { ComplianceService } from './compliance.service';

@Module({
  imports: [NotificationsModule],
  controllers: [ComplianceController],
  providers: [ComplianceService, ComplianceReminderScheduler],
})
export class ComplianceModule {}
