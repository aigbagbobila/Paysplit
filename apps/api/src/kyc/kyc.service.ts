import {
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { KycStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AccountsService } from '../accounts/accounts.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { DOJAH_CLIENT, DojahError } from './dojah.client';
import type { DojahClient, KycIdType } from './dojah.client';
import type { KycSubmission } from './kyc.dto';

export interface KycSummary {
  status: KycStatus;
  idType: 'BVN' | 'NIN' | null;
  idLast4: string | null;
  failureReason: string | null;
  submittedAt: Date | null;
  decidedAt: Date | null;
}

export interface KycOptionsView {
  supported: Array<{ idType: KycIdType; label: string; country: string }>;
  unsupported: Array<{ idType: 'PASSPORT' | 'DRIVERS_LICENCE'; label: string; reason: string }>;
  livenessRequired: true;
}

/** Dojah returns probability as 0–1 or 0–100; store a 0–100 percentage. */
function livenessPercentage(probability: number | null): number | null {
  if (probability === null || !Number.isFinite(probability)) return null;
  const pct = probability <= 1 ? probability * 100 : probability;
  return Math.max(0, Math.min(100, Math.round(pct * 100) / 100));
}

@Injectable()
export class KycService {
  private readonly logger = new Logger(KycService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(DOJAH_CLIENT) private readonly dojah: DojahClient,
    private readonly audit: AuditService,
    private readonly accounts: AccountsService,
    private readonly notifications: NotificationsService,
  ) {}

  getOptions(): KycOptionsView {
    return {
      supported: [
        { idType: 'BVN', label: 'Bank Verification Number (BVN)', country: 'NG' },
        { idType: 'NIN', label: 'National Identification Number (NIN)', country: 'NG' },
      ],
      unsupported: [
        {
          idType: 'PASSPORT',
          label: 'International passport',
          reason: 'NOT_SUPPORTED_YET',
        },
        {
          idType: 'DRIVERS_LICENCE',
          label: "Driver's licence",
          reason: 'NOT_SUPPORTED_YET',
        },
      ],
      livenessRequired: true,
    };
  }

  async getStatus(userId: string): Promise<KycSummary> {
    const row = await this.prisma.kycVerification.findUnique({ where: { userId } });
    if (!row) {
      return {
        status: 'NOT_STARTED',
        idType: null,
        idLast4: null,
        failureReason: null,
        submittedAt: null,
        decidedAt: null,
      };
    }
    return {
      status: row.status,
      idType: row.idType === 'BVN' || row.idType === 'NIN' ? row.idType : null,
      idLast4: row.idLast4,
      failureReason: row.failureReason,
      submittedAt: row.submittedAt,
      decidedAt: row.decidedAt,
    };
  }

  async submit(userId: string, input: KycSubmission): Promise<KycSummary> {
    if (input.idType !== 'BVN' && input.idType !== 'NIN') {
      throw new UnprocessableEntityException({
        code: 'KYC_ID_TYPE_NOT_SUPPORTED',
        message:
          input.idType === 'PASSPORT'
            ? 'International passport verification is not supported yet. Use BVN or NIN.'
            : "Driver's licence verification is not supported yet. Use BVN or NIN.",
      });
    }
    const idType: KycIdType = input.idType;
    const existing = await this.prisma.kycVerification.findUnique({ where: { userId } });
    if (existing?.status === 'VERIFIED') {
      throw new ConflictException({
        code: 'ALREADY_VERIFIED',
        message: 'Your identity is already verified.',
      });
    }

    // Only the last four digits are ever persisted.
    const idLast4 = input.idNumber.slice(-4);
    const submittedAt = new Date();

    await this.prisma.kycVerification.upsert({
      where: { userId },
      create: {
        userId,
        provider: 'dojah',
        providerReference: `kyc_${randomUUID()}`,
        idType,
        idLast4,
        status: 'PENDING',
        submittedAt,
      },
      update: {
        provider: 'dojah',
        providerReference: `kyc_${randomUUID()}`,
        idType,
        idLast4,
        status: 'PENDING',
        selfieMatchScore: null,
        livenessScore: null,
        failureReason: null,
        submittedAt,
        decidedAt: null,
      },
    });

    // Step 1: liveness. The selfie must be a real live person before we spend
    // an identity lookup or trust a face match.
    let liveness;
    try {
      liveness = await this.dojah.checkLiveness({ selfieImageBase64: input.selfieImage });
    } catch (error) {
      await this.markFailed(userId, error);
      throw this.toHttpError(error);
    }
    const livenessScore = livenessPercentage(liveness.probability);

    if (!liveness.live) {
      const rejected = await this.prisma.kycVerification.update({
        where: { userId },
        data: {
          status: 'FAILED',
          livenessScore,
          failureReason: 'LIVENESS_FAILED',
          decidedAt: new Date(),
        },
      });
      await this.auditSafely({
        userId,
        actorType: 'USER',
        action: 'KYC_FAILED',
        entityType: 'kyc_verification',
        entityId: rejected.id,
        after: { status: 'FAILED', reason: 'LIVENESS_FAILED', provider: 'dojah' },
      });
      await this.notifications.notify({
        userId,
        type: 'KYC_FAILED',
        title: 'Identity check failed',
        body: 'We could not confirm you are a live person. Try again in good lighting with a live selfie.',
      });
      return {
        status: rejected.status,
        idType,
        idLast4: rejected.idLast4,
        failureReason: rejected.failureReason,
        submittedAt: rejected.submittedAt,
        decidedAt: rejected.decidedAt,
      };
    }

    // Step 2: identity record + selfie match against that record.
    let result;
    try {
      result = await this.dojah.verify({
        idType,
        idNumber: input.idNumber,
        selfieImageBase64: input.selfieImage,
      });
    } catch (error) {
      await this.markFailed(userId, error);
      throw this.toHttpError(error);
    }

    const status: KycStatus = result.matched ? 'VERIFIED' : 'FAILED';
    const updated = await this.prisma.kycVerification.update({
      where: { userId },
      data: {
        status,
        selfieMatchScore: result.confidence,
        livenessScore,
        failureReason: result.matched ? null : 'SELFIE_MISMATCH',
        decidedAt: new Date(),
      },
    });

    await this.auditSafely({
      userId,
      actorType: 'USER',
      action: status === 'VERIFIED' ? 'KYC_VERIFIED' : 'KYC_FAILED',
      entityType: 'kyc_verification',
      entityId: updated.id,
      after: { status, idType, provider: 'dojah' },
    });

    await this.notifications.notify({
      userId,
      type: status === 'VERIFIED' ? 'KYC_VERIFIED' : 'KYC_FAILED',
      title: status === 'VERIFIED' ? 'Identity verified' : 'Identity check failed',
      body:
        status === 'VERIFIED'
          ? 'Your identity is verified. Your collection account is ready.'
          : 'We could not verify your identity. You can try again with a clearer selfie.',
    });

    if (status === 'VERIFIED') {
      // The BVN/NIN is still in memory here, so the HePaid account can be
      // reserved now without ever persisting the identity number. Failure is
      // non-fatal: the user can retry from the accounts screen.
      try {
        await this.accounts.provision(userId, {
          idType,
          idNumber: input.idNumber,
        });
      } catch {
        this.logger.warn('Collection account provisioning failed after KYC');
      }
    }

    return {
      status: updated.status,
      idType,
      idLast4: updated.idLast4,
      failureReason: updated.failureReason,
      submittedAt: updated.submittedAt,
      decidedAt: updated.decidedAt,
    };
  }

  private async markFailed(userId: string, error: unknown): Promise<void> {
    const reason = error instanceof DojahError ? error.code : 'PROVIDER_ERROR';
    await this.prisma.kycVerification.update({
      where: { userId },
      data: { status: 'FAILED', failureReason: reason, decidedAt: new Date() },
    });
    await this.auditSafely({
      userId,
      actorType: 'USER',
      action: 'KYC_FAILED',
      entityType: 'kyc_verification',
      after: { status: 'FAILED', reason },
    });
  }

  private toHttpError(error: unknown): HttpException {
    if (error instanceof DojahError) {
      if (error.code === 'RATE_LIMITED') {
        return new HttpException(
          { code: 'KYC_RATE_LIMITED', message: 'Too many attempts. Try again in a minute.' },
          429,
        );
      }
      if (error.code === 'PROVIDER_REJECTED') {
        return new HttpException(
          {
            code: 'KYC_REJECTED',
            message: 'We could not verify those details. Check them and try again.',
          },
          422,
        );
      }
    }
    return new ServiceUnavailableException({
      code: 'KYC_PROVIDER_UNAVAILABLE',
      message: 'Identity verification is temporarily unavailable.',
    });
  }

  /** Audit failures are logged, never allowed to fail a decided verification. */
  private async auditSafely(entry: Parameters<AuditService['record']>[0]): Promise<void> {
    try {
      await this.audit.record(entry);
    } catch {
      this.logger.warn('Failed to write audit log');
    }
  }
}
