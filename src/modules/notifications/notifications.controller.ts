import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../../common/roles/types';
import {
  CreateNotificationDto,
  NotificationListQueryDto,
  UpdateNotificationSettingsDto,
} from './dto/notification.dto';
import { IsString, Matches, MaxLength } from 'class-validator';
import { NotificationPushService } from './notification-push.service';
import { NotificationsService } from './notifications.service';

class PushTokenDto {
  @IsString()
  @Matches(/^\S+$/)
  @MaxLength(4096)
  token!: string;
}

@ApiTags('Notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly push: NotificationPushService,
  ) {}

  @Get('push/status')
  @RequirePermission('notifications', 'view')
  pushStatus() {
    return { configured: this.push.configured };
  }

  @Put('push/device')
  @RequirePermission('notifications', 'edit')
  registerPush(@CurrentUser() user: JwtPayload, @Body() body: PushTokenDto) {
    return this.push.register(user.sub, body.token);
  }

  @Delete('push/device')
  @RequirePermission('notifications', 'edit')
  removePush(@CurrentUser() user: JwtPayload, @Body() body: PushTokenDto) {
    return this.push.remove(user.sub, body.token);
  }

  @Post('push/test')
  @RequirePermission('notifications', 'edit')
  testPush(@CurrentUser() user: JwtPayload, @Body() body: PushTokenDto) {
    return this.push.test(user.sub, body.token);
  }

  @Get()
  @RequirePermission('notifications', 'view')
  @ApiOperation({ summary: 'List my notifications' })
  list(
    @CurrentUser() user: JwtPayload,
    @Query() query: NotificationListQueryDto,
  ) {
    const unreadOnly =
      query.unreadOnly === '1' || query.unreadOnly === 'true';
    return this.notifications.list(user, unreadOnly);
  }

  @Get('unread-count')
  @RequirePermission('notifications', 'view')
  @ApiOperation({ summary: 'Unread notification count' })
  unreadCount(@CurrentUser() user: JwtPayload) {
    return this.notifications.unreadCount(user);
  }

  @Get('settings')
  @RequirePermission('notifications', 'view')
  @ApiOperation({ summary: 'Get my notification preferences' })
  getSettings(@CurrentUser() user: JwtPayload) {
    return this.notifications.getSettings(user);
  }

  @Put('settings')
  @RequirePermission('notifications', 'edit')
  @ApiOperation({ summary: 'Update my notification preferences' })
  updateSettings(
    @CurrentUser() user: JwtPayload,
    @Body() body: UpdateNotificationSettingsDto,
  ) {
    return this.notifications.updateSettings(user, body);
  }

  @Post('telegram/test')
  @RequirePermission('notifications', 'edit')
  @ApiOperation({ summary: 'Send a Telegram test message to my saved chat id' })
  sendTelegramTest(@CurrentUser() user: JwtPayload) {
    return this.notifications.sendTelegramTest(user);
  }

  @Post('mark-all-read')
  @RequirePermission('notifications', 'edit')
  @ApiOperation({ summary: 'Mark all my notifications as read' })
  markAllRead(@CurrentUser() user: JwtPayload) {
    return this.notifications.markAllRead(user);
  }

  @Post()
  @RequirePermission('notifications', 'create')
  @ApiOperation({ summary: 'Create notification for a user (HR)' })
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateNotificationDto,
  ) {
    return this.notifications.create(user, dto);
  }

  @Patch(':id/dismiss')
  @RequirePermission('notifications', 'edit')
  @ApiOperation({ summary: 'Dismiss my notification' })
  dismiss(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.notifications.dismiss(id, user);
  }

  @Patch(':id/read')
  @RequirePermission('notifications', 'edit')
  @ApiOperation({ summary: 'Mark notification as read' })
  markRead(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.notifications.markRead(id, user);
  }
}
