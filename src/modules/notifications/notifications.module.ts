import { NotificationPushService } from './notification-push.service';
import { Global, Module, forwardRef } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { TelegramBotService } from './telegram-bot.service';

@Global()
@Module({
  imports: [forwardRef(() => ApprovalsModule)],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationPushService, TelegramBotService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
