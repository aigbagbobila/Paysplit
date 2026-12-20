import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ENV } from '../config/env.module';
import type { Env } from '../config/env';
import type { ClerkDirectory, ClerkProfile } from './auth.types';

interface ClerkEmail {
  id?: string;
  email_address?: string;
}

interface ClerkUserResponse {
  first_name?: string | null;
  last_name?: string | null;
  username?: string | null;
  primary_email_address_id?: string | null;
  email_addresses?: ClerkEmail[];
}

@Injectable()
export class HttpClerkDirectory implements ClerkDirectory {
  constructor(@Inject(ENV) private readonly env: Env) {}

  async getProfile(clerkUserId: string): Promise<ClerkProfile> {
    let response: Response;
    try {
      response = await fetch(
        `${this.env.CLERK_API_URL}/v1/users/${encodeURIComponent(clerkUserId)}`,
        {
          headers: { Authorization: `Bearer ${this.env.CLERK_SECRET_KEY}` },
          signal: AbortSignal.timeout(8_000),
        },
      );
    } catch {
      throw new ServiceUnavailableException('Could not load your profile');
    }

    if (!response.ok) {
      // The response body is intentionally not read or logged.
      throw new ServiceUnavailableException('Could not load your profile');
    }

    let data: ClerkUserResponse;
    try {
      data = (await response.json()) as ClerkUserResponse;
    } catch {
      throw new ServiceUnavailableException('Could not load your profile');
    }

    const emails = Array.isArray(data.email_addresses) ? data.email_addresses : [];
    const primary =
      emails.find((entry) => entry.id && entry.id === data.primary_email_address_id) ?? emails[0];
    const email = primary?.email_address?.trim().toLowerCase();
    if (!email) {
      throw new ServiceUnavailableException('Your account has no email address');
    }

    const fullName = [data.first_name, data.last_name]
      .map((part) => (typeof part === 'string' ? part.trim() : ''))
      .filter(Boolean)
      .join(' ');
    const username = typeof data.username === 'string' ? data.username.trim() : '';
    const emailHandle = email.split('@')[0]?.trim() ?? '';

    return {
      email,
      fullName: fullName || username || emailHandle || null,
    };
  }
}
