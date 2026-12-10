import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export const DISBURSEMENT_GATE = Symbol('DISBURSEMENT_GATE');

export interface DisbursementGate {
  /** Throws unless the user's KYC is VERIFIED. Never rely on the UI for this. */
  assertCanDisburse(userId: string): Promise<void>;
  isVerified(userId: string): Promise<boolean>;
}

@Injectable()
export class KycDisbursementGate implements DisbursementGate {
  constructor(private readonly prisma: PrismaService) {}

  async isVerified(userId: string): Promise<boolean> {
    const kyc = await this.prisma.kycVerification.findUnique({
      where: { userId },
      select: { status: true },
    });
    return kyc?.status === 'VERIFIED';
  }

  async assertCanDisburse(userId: string): Promise<void> {
    if (!(await this.isVerified(userId))) {
      throw new ForbiddenException({
        code: 'KYC_REQUIRED',
        message: 'Verify your identity before sending money.',
      });
    }
  }
}
