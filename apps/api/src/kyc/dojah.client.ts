import { Inject, Injectable } from '@nestjs/common';
import { ENV } from '../config/env.module';
import type { Env } from '../config/env';

export type KycIdType = 'BVN' | 'NIN';

export interface DojahVerificationInput {
  idType: KycIdType;
  idNumber: string;
  /** Base64 JPEG/PNG without the data URI prefix. */
  selfieImageBase64: string;
}

export interface DojahVerificationResult {
  matched: boolean;
  confidence: number | null;
}

export type DojahErrorCode =
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_REJECTED'
  | 'RATE_LIMITED'
  | 'INVALID_RESPONSE';

export class DojahError extends Error {
  constructor(
    readonly code: DojahErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DojahError';
  }
}

export interface DojahClient {
  verify(input: DojahVerificationInput): Promise<DojahVerificationResult>;
}

export const DOJAH_CLIENT = Symbol('DOJAH_CLIENT');

interface DojahVerifyResponse {
  entity?: {
    selfie_verification?: {
      match?: unknown;
      confidence_value?: unknown;
    };
  };
}

@Injectable()
export class HttpDojahClient implements DojahClient {
  constructor(@Inject(ENV) private readonly env: Env) {}

  async verify(input: DojahVerificationInput): Promise<DojahVerificationResult> {
    const path = input.idType === 'BVN' ? 'bvn' : 'nin';
    const body = {
      [path]: input.idNumber,
      selfie_image: input.selfieImageBase64,
      threshold: this.env.DOJAH_MATCH_THRESHOLD,
    };

    let response: Response;
    try {
      response = await fetch(`${this.env.DOJAH_BASE_URL}/api/v1/kyc/${path}/verify`, {
        method: 'POST',
        headers: {
          // Dojah expects the raw key, not a Bearer token.
          Authorization: this.env.DOJAH_SECRET_KEY,
          AppId: this.env.DOJAH_APP_ID,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new DojahError('PROVIDER_UNAVAILABLE', 'Dojah could not be reached');
    }

    if (response.status === 429) {
      throw new DojahError('RATE_LIMITED', 'Dojah rate limit reached');
    }
    if (!response.ok) {
      // Never read or log the body: it can contain identity data.
      throw new DojahError(
        response.status >= 500 ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_REJECTED',
        `Dojah rejected the verification (${response.status})`,
      );
    }

    let payload: DojahVerifyResponse;
    try {
      payload = (await response.json()) as DojahVerifyResponse;
    } catch {
      throw new DojahError('INVALID_RESPONSE', 'Dojah returned an unreadable response');
    }

    const selfie = payload.entity?.selfie_verification;
    if (!selfie || typeof selfie.match !== 'boolean') {
      throw new DojahError('INVALID_RESPONSE', 'Dojah response did not include a match result');
    }

    const confidence =
      typeof selfie.confidence_value === 'number' && Number.isFinite(selfie.confidence_value)
        ? selfie.confidence_value
        : null;

    return { matched: selfie.match, confidence };
  }
}
