import { Injectable, NotFoundException } from '@nestjs/common';
import type { OnboardingStep } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { nextRunAt } from '../splits/schedule';
import type { UpdateProfileInput } from './profile.dto';

export interface ChecklistItem {
  key:
    | 'profile'
    | 'kyc'
    | 'collection_account'
    | 'first_wallet'
    | 'first_beneficiary'
    | 'first_rule'
    | 'schedule_payday';
  label: string;
  complete: boolean;
  detail: string;
}

export interface OnboardingProgress {
  completed: number;
  total: number;
  percentBps: number;
}

export interface ProfileView {
  email: string;
  fullName: string | null;
  phone: string | null;
  employerName: string | null;
  expectedSalaryKobo: string | null;
  expectedPayday: number | null;
  verificationCountry: string | null;
  verificationLocation: string | null;
  onboardingStatus: string;
  onboardingStep: OnboardingStep;
  progress: OnboardingProgress;
}

export interface OnboardingChecklistView {
  items: ChecklistItem[];
  completed: number;
  total: number;
  percentBps: number;
  onboardingStep: OnboardingStep;
  canDisburse: boolean;
  disbursementNotice: string;
}

function progressOf(items: ChecklistItem[]): OnboardingProgress {
  const completed = items.filter((item) => item.complete).length;
  const total = items.length;
  return {
    completed,
    total,
    percentBps: total === 0 ? 0 : Number((BigInt(completed) * 10_000n) / BigInt(total)),
  };
}

@Injectable()
export class ProfileService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string): Promise<ProfileView> {
    const user = await this.requireUser(userId);
    const { items, step } = await this.buildState(user);
    if (user.onboardingStep !== step) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { onboardingStep: step },
      });
    }
    return this.toProfileView({ ...user, onboardingStep: step }, progressOf(items));
  }

  async update(userId: string, input: UpdateProfileInput): Promise<ProfileView> {
    const existing = await this.requireUser(userId);
    const data: {
      fullName?: string | null;
      phone?: string | null;
      employerName?: string | null;
      expectedSalaryKobo?: bigint | null;
      expectedPayday?: number | null;
      verificationCountry?: string | null;
      verificationLocation?: string | null;
    } = {};

    if (input.fullName !== undefined) data.fullName = input.fullName;
    if (input.phone !== undefined) data.phone = input.phone;
    if (input.employerName !== undefined) data.employerName = input.employerName;
    if (input.expectedSalaryKobo !== undefined) data.expectedSalaryKobo = input.expectedSalaryKobo;
    if (input.expectedPayday !== undefined) data.expectedPayday = input.expectedPayday;
    if (input.verificationCountry !== undefined) {
      data.verificationCountry = input.verificationCountry?.toUpperCase() ?? null;
    }
    if (input.verificationLocation !== undefined)
      data.verificationLocation = input.verificationLocation;

    const updated = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({ where: { id: userId }, data });
      if (typeof input.expectedPayday === 'number') {
        await tx.paySchedule.upsert({
          where: { userId },
          create: {
            userId,
            dayOfMonth: input.expectedPayday,
            enabled: true,
            nextRunAt: nextRunAt(input.expectedPayday, new Date()),
            timezone: 'Africa/Lagos',
          },
          update: {
            dayOfMonth: input.expectedPayday,
            enabled: true,
            nextRunAt: nextRunAt(input.expectedPayday, new Date()),
          },
        });
      }
      return user;
    });

    const { items, step } = await this.buildState({ ...existing, ...updated });
    if (updated.onboardingStep !== step) {
      await this.prisma.user.update({ where: { id: userId }, data: { onboardingStep: step } });
    }
    return this.toProfileView({ ...updated, onboardingStep: step }, progressOf(items));
  }

  async checklist(userId: string): Promise<OnboardingChecklistView> {
    const user = await this.requireUser(userId);
    const { items, step, canDisburse } = await this.buildState(user);
    if (user.onboardingStep !== step) {
      await this.prisma.user.update({ where: { id: userId }, data: { onboardingStep: step } });
    }
    const progress = progressOf(items);
    return {
      items,
      ...progress,
      onboardingStep: step,
      canDisburse,
      disbursementNotice: canDisburse
        ? 'Identity verified. Payouts can be disbursed after a salary arrives and your split runs.'
        : 'You can finish setup now, but payouts stay blocked until identity verification (KYC) is VERIFIED.',
    };
  }

  private async requireUser(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  private async buildState(user: {
    id: string;
    fullName: string | null;
    employerName: string | null;
    expectedSalaryKobo: bigint | null;
    expectedPayday: number | null;
    verificationCountry: string | null;
    verificationLocation: string | null;
    onboardingStatus: string;
  }): Promise<{ items: ChecklistItem[]; step: OnboardingStep; canDisburse: boolean }> {
    const [kyc, collection, walletCount, beneficiaryCount, ruleCount, schedule] = await Promise.all(
      [
        this.prisma.kycVerification.findUnique({
          where: { userId: user.id },
          select: { status: true },
        }),
        this.prisma.collectionAccount.findUnique({
          where: { userId: user.id },
          select: { status: true },
        }),
        this.prisma.savingsWallet.count({
          where: { userId: user.id, archivedAt: null },
        }),
        this.prisma.beneficiary.count({
          where: { userId: user.id, status: 'ACTIVE' },
        }),
        this.prisma.splitRule.count({
          where: { userId: user.id, enabled: true },
        }),
        this.prisma.paySchedule.findUnique({
          where: { userId: user.id },
          select: { enabled: true, dayOfMonth: true },
        }),
      ],
    );

    const profileComplete =
      Boolean(user.fullName?.trim()) &&
      Boolean(user.verificationCountry) &&
      Boolean(user.verificationLocation?.trim());
    const kycComplete = kyc?.status === 'VERIFIED';
    const scheduleComplete =
      Boolean(user.employerName?.trim()) &&
      user.expectedSalaryKobo !== null &&
      user.expectedPayday !== null &&
      Boolean(schedule?.enabled) &&
      schedule?.dayOfMonth === user.expectedPayday;

    const items: ChecklistItem[] = [
      {
        key: 'profile',
        label: 'Basic profile and verification location',
        complete: profileComplete,
        detail: profileComplete
          ? 'Your profile and location are ready.'
          : 'Add your full name, country and verification location.',
      },
      {
        key: 'kyc',
        label: 'Verify your identity',
        complete: kycComplete,
        detail: kycComplete
          ? 'Identity verified with liveness and ID match.'
          : 'Complete ID verification and biometric liveness.',
      },
      {
        key: 'collection_account',
        label: 'Collection account',
        complete: collection?.status === 'ACTIVE',
        detail:
          collection?.status === 'ACTIVE'
            ? 'Your dedicated salary account is active.'
            : 'A collection account is created automatically once KYC is verified.',
      },
      {
        key: 'first_wallet',
        label: 'First wallet',
        complete: walletCount > 0,
        detail:
          walletCount > 0
            ? 'You have a wallet for internal allocations.'
            : 'Create a savings, bills or goal wallet.',
      },
      {
        key: 'first_beneficiary',
        label: 'First beneficiary',
        complete: beneficiaryCount > 0,
        detail:
          beneficiaryCount > 0
            ? 'You have an external bank recipient.'
            : 'Add a beneficiary bank account for external payouts.',
      },
      {
        key: 'first_rule',
        label: 'First split rule',
        complete: ruleCount > 0,
        detail:
          ruleCount > 0
            ? 'Your salary split has an enabled rule.'
            : 'Configure how a salary should be split.',
      },
      {
        key: 'schedule_payday',
        label: 'Employer, salary and payday',
        complete: scheduleComplete,
        detail: scheduleComplete
          ? 'Salary details and payday schedule are set.'
          : 'Add employer, expected salary, expected payday and enable the schedule.',
      },
    ];

    const canDisburse = kycComplete;
    const allComplete = items.every((item) => item.complete);
    const step: OnboardingStep = allComplete
      ? 'COMPLETE'
      : kycComplete
        ? 'FINANCIAL_SETUP'
        : 'IDENTITY';
    return { items, step, canDisburse };
  }

  private toProfileView(
    user: {
      email: string;
      fullName: string | null;
      phone: string | null;
      employerName: string | null;
      expectedSalaryKobo: bigint | null;
      expectedPayday: number | null;
      verificationCountry: string | null;
      verificationLocation: string | null;
      onboardingStatus: string;
      onboardingStep: OnboardingStep;
    },
    progress: OnboardingProgress,
  ): ProfileView {
    return {
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      employerName: user.employerName,
      expectedSalaryKobo: user.expectedSalaryKobo?.toString() ?? null,
      expectedPayday: user.expectedPayday,
      verificationCountry: user.verificationCountry,
      verificationLocation: user.verificationLocation,
      onboardingStatus: user.onboardingStatus,
      onboardingStep: user.onboardingStep,
      progress,
    };
  }
}
