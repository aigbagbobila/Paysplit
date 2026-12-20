import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../config/env';

const { createTransport } = vi.hoisted(() => ({ createTransport: vi.fn() }));

vi.mock('nodemailer', () => ({ default: { createTransport } }));

import { EmailService } from './email.service';

describe('EmailService', () => {
  beforeEach(() => {
    createTransport.mockReset();
  });

  it('creates the transporter with bounded SMTP timeouts', async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    createTransport.mockReturnValue({ sendMail });
    const env = {
      SMTP_HOST: 'smtp.example.com',
      SMTP_PORT: 587,
      SMTP_USER: 'user',
      SMTP_PASS: 'pass',
      SMTP_FROM: 'PaySplit <no-reply@example.com>',
    } as unknown as Env;

    const service = new EmailService(env);
    await service.send({
      to: 'ada@example.com',
      subject: 'Hello',
      text: 'Plain',
      html: '<p>Plain</p>',
    });

    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.example.com',
        port: 587,
        secure: false,
        connectionTimeout: expect.any(Number),
        greetingTimeout: expect.any(Number),
        socketTimeout: expect.any(Number),
      }),
    );
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'ada@example.com', subject: 'Hello' }),
    );
  });
});
