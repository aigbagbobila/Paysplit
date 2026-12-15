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

export interface DojahLivenessResult {
  live: boolean;
  /** Raw provider probability (Dojah returns either 0–1 or 0–100 depending on version). */
  probability: number | null;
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
  /** POST /api/v1/ml/liveness — checks the selfie is of a live person. */
  checkLiveness(input: { selfieImageBase64: string }): Promise<DojahLivenessResult>;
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

interface DojahLivenessResponse {
  entity?: {
    liveness?: {
      liveness_check?: unknown;
      liveness_probability?: unknown;
    };
  };
}

@Injectable()
export class HttpDojahClient implements DojahClient {
  constructor(@Inject(ENV) private readonly env: Env) {}

  private async post<T>(path: string, body: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.env.DOJAH_BASE_URL}${path}`, {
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
        `Dojah rejected the request (${response.status})`,
      );
    }

    try {
      return (await response.json()) as T;
    } catch {
      throw new DojahError('INVALID_RESPONSE', 'Dojah returned an unreadable response');
    }
  }

  async verify(input: DojahVerificationInput): Promise<DojahVerificationResult> {
    const path = input.idType === 'BVN' ? 'bvn' : 'nin';
    const payload = await this.post<DojahVerifyResponse>(`/api/v1/kyc/${path}/verify`, {
      [path]: input.idNumber,
      selfie_image: input.selfieImageBase64,
      threshold: this.env.DOJAH_MATCH_THRESHOLD,
    });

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

  async checkLiveness(input: { selfieImageBase64: string }): Promise<DojahLivenessResult> {
    const payload = await this.post<DojahLivenessResponse>('/api/v1/ml/liveness', {
      image: input.selfieImageBase64,
    });

    const liveness = payload.entity?.liveness;
    if (!liveness) {
      throw new DojahError('INVALID_RESPONSE', 'Dojah response did not include a liveness result');
    }

    const probability =
      typeof liveness.liveness_probability === 'number' &&
      Number.isFinite(liveness.liveness_probability)
        ? liveness.liveness_probability
        : null;

    let live: boolean;
    if (typeof liveness.liveness_check === 'boolean') {
      live = liveness.liveness_check;
    } else if (probability !== null) {
      // Docs: probability above 50 (or 0.5 on the 0–1 scale) means live.
      live = probability > 1 ? probability > 50 : probability > 0.5;
    } else {
      throw new DojahError('INVALID_RESPONSE', 'Dojah liveness result was empty');
    }

    return { live, probability };
  }
}
