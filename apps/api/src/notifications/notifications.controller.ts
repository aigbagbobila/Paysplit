import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { notificationPreferencesSchema } from './notifications.dto';
import type { NotificationPreferencesInput } from './notifications.dto';
import { NotificationsService } from './notifications.service';
import type {
  NotificationPreferencesView,
  NotificationView,
} from './notifications.service';

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('preferences')
  @ApiOperation({ summary: 'Notification and email preferences' })
  getPreferences(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<NotificationPreferencesView> {
    return this.notifications.getPreferences(user.id);
  }

  @Put('preferences')
  @ApiOperation({ summary: 'Update one or more notification preferences' })
  updatePreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(notificationPreferencesSchema))
    body: NotificationPreferencesInput,
  ): Promise<NotificationPreferencesView> {
    return this.notifications.updatePreferences(user.id, body);
  }

  @Get()
  @ApiOperation({ summary: 'Latest notifications and the unread count' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('limit') limit?: string,
  ): Promise<{ unread: number; items: NotificationView[] }> {
    const parsed = Number.parseInt(limit ?? '', 10);
    const take = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), 100) : 30;
    return this.notifications.list(user.id, take);
  }

  @Post('read-all')
  @HttpCode(204)
  @ApiOperation({ summary: 'Mark every notification read' })
  readAll(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.notifications.markAllRead(user.id);
  }

  @Post(':id/read')
  @HttpCode(204)
  @ApiOperation({ summary: 'Mark one notification read' })
  read(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.notifications.markRead(user.id, id);
  }
}
