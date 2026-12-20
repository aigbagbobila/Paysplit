import { Inject, Injectable } from '@nestjs/common';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { ENV } from '../config/env.module';
import type { Env } from '../config/env';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

// Hosts that block outbound SMTP ports (e.g. free PaaS tiers) drop packets instead of refusing
// them, so without explicit timeouts a send can hang for nodemailer's 2 minute default.
const SMTP_TIMEOUTS = {
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 20_000,
} as const;

@Injectable()
export class EmailService {
  private transporter: Transporter | null = null;

  constructor(@Inject(ENV) private readonly env: Env) {}

  private getTransporter(): Transporter {
    if (!this.transporter) {
      this.transporter = nodemailer.createTransport({
        host: this.env.SMTP_HOST,
        port: this.env.SMTP_PORT,
        secure: this.env.SMTP_PORT === 465,
        auth: { user: this.env.SMTP_USER, pass: this.env.SMTP_PASS },
        ...SMTP_TIMEOUTS,
      });
    }
    return this.transporter;
  }

  async send(message: EmailMessage): Promise<void> {
    await this.getTransporter().sendMail({
      from: this.env.SMTP_FROM,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  }
}
