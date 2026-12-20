import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmailService } from './email.service';
import type { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

const preference = {
  userId: 'user_1',
  splitCompleted: true,
  transferFailed: true,
  kycResult: true,
  payInReceived: true,
  ruleChanged: true,
  emailEnabled: true,
  updatedAt: new Date(),
};

describe('NotificationsService.notify', () => {
  const findUser = vi.fn();
  const createNotification = vi.fn();
  const send = vi.fn();
  let service: NotificationsService;

  beforeEach(() => {
    findUser.mockReset().mockResolvedValue({
      email: 'ada@example.com',
      notificationPreference: preference,
    });
    createNotification.mockReset().mockResolvedValue({});
    send.mockReset().mockResolvedValue(undefined);

    service = new NotificationsService(
      { user: { findUnique: findUser }, notification: { create: createNotification } } as unknown as PrismaService,
      { send } as unknown as EmailService,
    );
  });

  it('records the notification and emails the user', async () => {
    await service.notify({
      userId: 'user_1',
      type: 'SPLIT_COMPLETED',
      title: 'Salary split complete',
      body: '₦600,000.00 was split.',
    });

    expect(createNotification).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user_1',
        type: 'SPLIT_COMPLETED',
      }),
    });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'ada@example.com', subject: 'Salary split complete' }),
    );
  });

  it('respects a disabled category without recording or emailing', async () => {
    findUser.mockResolvedValue({
      email: 'ada@example.com',
      notificationPreference: { ...preference, payInReceived: false },
    });

    await service.notify({
      userId: 'user_1',
      type: 'PAY_IN_RECEIVED',
      title: 'Salary received',
      body: 'Money arrived.',
    });

    expect(createNotification).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('does not email when email is disabled but still records in-app', async () => {
    findUser.mockResolvedValue({
      email: 'ada@example.com',
      notificationPreference: { ...preference, emailEnabled: false },
    });

    await service.notify({
      userId: 'user_1',
      type: 'RULE_CHANGED',
      title: 'Rules updated',
      body: 'Two destinations.',
    });

    expect(createNotification).toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('swallows an email failure so money operations never fail', async () => {
    send.mockRejectedValue(new Error('smtp down'));

    await expect(
      service.notify({
        userId: 'user_1',
        type: 'TRANSFER_FAILED',
        title: 'Payout failed',
        body: 'Money returned.',
      }),
    ).resolves.toBeUndefined();
    expect(createNotification).toHaveBeenCalled();
  });

  it('returns without waiting for a slow email send', async () => {
    send.mockReturnValue(new Promise(() => undefined));

    const outcome = await Promise.race([
      service
        .notify({
          userId: 'user_1',
          type: 'RULE_CHANGED',
          title: 'Split rules updated',
          body: 'Two destinations.',
        })
        .then(() => 'notified'),
      new Promise((resolve) => setTimeout(() => resolve('timed out'), 200)),
    ]);

    expect(outcome).toBe('notified');
    expect(createNotification).toHaveBeenCalled();
    expect(send).toHaveBeenCalled();
  });
});
