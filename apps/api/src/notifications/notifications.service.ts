import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { NotificationPreference } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from './email.service';
import type { NotificationPreferencesInput } from './notifications.dto';
import { renderNotificationEmail } from './notification-templates';

export type NotificationType =
  | 'PAY_IN_RECEIVED'
  | 'SPLIT_COMPLETED'
  | 'SPLIT_PARTIALLY_COMPLETED'
  | 'SPLIT_FAILED'
  | 'TRANSFER_FAILED'
  | 'KYC_VERIFIED'
  | 'KYC_FAILED'
  | 'RULE_CHANGED';

export interface NotifyInput {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  metadata?: Record<string, string>;
}

export interface NotificationView {
  id: string;
  type: string;
  title: string;
  body: string;
  readAt: Date | null;
  createdAt: Date;
}

export interface NotificationPreferencesView {
  splitCompleted: boolean;
  transferFailed: boolean;
  kycResult: boolean;
  payInReceived: boolean;
  ruleChanged: boolean;
  emailEnabled: boolean;
}

const DEFAULT_PREFERENCES: NotificationPreferencesView = {
  splitCompleted: true,
  transferFailed: true,
  kycResult: true,
  payInReceived: true,
  ruleChanged: true,
  emailEnabled: true,
};

const PREFERENCE_BY_TYPE: Record<NotificationType, keyof NotificationPreferencesView> = {
  PAY_IN_RECEIVED: 'payInReceived',
  SPLIT_COMPLETED: 'splitCompleted',
  SPLIT_PARTIALLY_COMPLETED: 'splitCompleted',
  SPLIT_FAILED: 'splitCompleted',
  TRANSFER_FAILED: 'transferFailed',
  KYC_VERIFIED: 'kycResult',
  KYC_FAILED: 'kycResult',
  RULE_CHANGED: 'ruleChanged',
};

function toViews(preference: NotificationPreference): NotificationPreferencesView {
  return {
    splitCompleted: preference.splitCompleted,
    transferFailed: preference.transferFailed,
    kycResult: preference.kycResult,
    payInReceived: preference.payInReceived,
    ruleChanged: preference.ruleChanged,
    emailEnabled: preference.emailEnabled,
  };
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  /**
   * Notifications are a side effect of money operations, so every failure here
   * is logged and swallowed: a mail outage must never fail a split or webhook.
   */
  async notify(input: NotifyInput): Promise<void> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: input.userId },
        select: { email: true, notificationPreference: true },
      });
      if (!user) return;

      const preferences = user.notificationPreference
        ? toViews(user.notificationPreference)
        : DEFAULT_PREFERENCES;

      if (!preferences[PREFERENCE_BY_TYPE[input.type]]) return;

      await this.prisma.notification.create({
        data: {
          userId: input.userId,
          type: input.type,
          title: input.title,
          body: input.body,
          metadata: input.metadata as Prisma.InputJsonValue | undefined,
        },
      });

      if (preferences.emailEnabled && user.email) {
        const rendered = renderNotificationEmail(input.title, input.body);
        // Email delivery is fire-and-forget: an unreachable SMTP server must never hold up the
        // HTTP response of the action that triggered this notification.
        void Promise.resolve()
          .then(() => this.email.send({ to: user.email, ...rendered }))
          .catch(() => {
            this.logger.warn('Notification email failed to send');
          });
      }
    } catch {
      this.logger.warn('Failed to record a notification');
    }
  }

  async list(
    userId: string,
    limit: number,
  ): Promise<{ unread: number; items: NotificationView[] }> {
    const [items, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: {
          id: true,
          type: true,
          title: true,
          body: true,
          readAt: true,
          createdAt: true,
        },
      }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return { unread, items };
  }

  async markRead(userId: string, notificationId: string): Promise<void> {
    const result = await this.prisma.notification.updateMany({
      where: { id: notificationId, userId },
      data: { readAt: new Date() },
    });
    if (result.count === 0) throw new NotFoundException('Notification not found');
  }

  async markAllRead(userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
  }

  async getPreferences(userId: string): Promise<NotificationPreferencesView> {
    const preference = await this.prisma.notificationPreference.findUnique({
      where: { userId },
    });
    return preference ? toViews(preference) : { ...DEFAULT_PREFERENCES };
  }

  async updatePreferences(
    userId: string,
    input: NotificationPreferencesInput,
  ): Promise<NotificationPreferencesView> {
    const preference = await this.prisma.notificationPreference.upsert({
      where: { userId },
      create: { userId, ...DEFAULT_PREFERENCES, ...input },
      update: input,
    });
    return toViews(preference);
  }
}
