import { PrismaClient } from '@prisma/client';
import { formatKobo } from '@paysplit/shared';
import {
  collectionAccountCode,
  payInJournal,
  savingsAccountCode,
} from '../src/ledger/postings';
import { nextRunAt } from '../src/splits/schedule';

const prisma = new PrismaClient();

const DEMO = {
  clerkUserId: 'demo_clerk_user',
  email: 'demo@paysplit.test',
  fullName: 'Ada Obi',
  collectionNumber: '9012345678',
  grossKobo: 60_000_000n,
  providerFeeKobo: 1_200_000n,
  netKobo: 58_800_000n,
} as const;

const WALLETS = [
  {
    id: 'a1111111-1111-4111-8111-111111111111',
    name: 'Rent',
    type: 'BILLS' as const,
    purpose: 'Monthly rent',
    targetKobo: 5_000_000n,
  },
  {
    id: 'a2222222-2222-4222-8222-222222222222',
    name: 'Emergency fund',
    type: 'GOAL' as const,
    purpose: 'Six months of expenses',
    targetKobo: 30_000_000n,
  },
];

const BENEFICIARIES = [
  {
    label: 'Mother',
    bankCode: '057',
    bankName: 'Zenith Bank',
    accountNumber: '0123456789',
    resolvedAccountName: 'GRACE OBI',
  },
  {
    label: 'Brother',
    bankCode: '058',
    bankName: 'GTBank',
    accountNumber: '0234567891',
    resolvedAccountName: 'EMMANUEL OBI',
  },
];

async function ensurePlatformAccounts(): Promise<void> {
  const accounts = [
    { code: 'provider_balance', type: 'ASSET' as const },
    { code: 'provider_fee_expense', type: 'EXPENSE' as const },
    { code: 'platform_equity', type: 'EQUITY' as const },
  ];
  for (const account of accounts) {
    await prisma.ledgerAccount.upsert({
      where: { code: account.code },
      create: { ...account, ownerType: 'PLATFORM', currency: 'NGN' },
      update: {},
    });
  }
}

async function main(): Promise<void> {
  await ensurePlatformAccounts();

  const user = await prisma.user.upsert({
    where: { clerkUserId: DEMO.clerkUserId },
    create: {
      clerkUserId: DEMO.clerkUserId,
      email: DEMO.email,
      fullName: DEMO.fullName,
      onboardingStatus: 'COMPLETE',
      onboardingStep: 'COMPLETE',
      employerName: 'Monnify Demo Ltd',
      expectedSalaryKobo: DEMO.grossKobo,
      expectedPayday: 25,
      verificationCountry: 'NG',
      verificationLocation: 'Lagos',
    },
    update: {
      email: DEMO.email,
      fullName: DEMO.fullName,
      onboardingStep: 'COMPLETE',
      employerName: 'Monnify Demo Ltd',
      expectedSalaryKobo: DEMO.grossKobo,
      expectedPayday: 25,
      verificationCountry: 'NG',
      verificationLocation: 'Lagos',
    },
  });

  await prisma.kycVerification.upsert({
    where: { userId: user.id },
    create: {
      userId: user.id,
      provider: 'dojah',
      providerReference: 'seed_kyc_demo',
      idType: 'BVN',
      idLast4: '2222',
      status: 'VERIFIED',
      selfieMatchScore: 98.4,
      submittedAt: new Date(),
      decidedAt: new Date(),
    },
    update: { status: 'VERIFIED', failureReason: null, decidedAt: new Date() },
  });

  const collection = await prisma.collectionAccount.upsert({
    where: { userId: user.id },
    create: {
      userId: user.id,
      provider: 'hepaid',
      providerReference: `ps_col_${user.id}`,
      accountName: `${DEMO.fullName} - PaySplit`,
      bankName: 'Wema Bank',
      bankCode: '035',
      accountNumber: DEMO.collectionNumber,
      status: 'ACTIVE',
      provisionedAt: new Date(),
    },
    update: { status: 'ACTIVE', accountNumber: DEMO.collectionNumber },
  });

  await prisma.ledgerAccount.upsert({
    where: { code: collectionAccountCode(user.id) },
    create: {
      code: collectionAccountCode(user.id),
      ownerType: 'USER',
      ownerId: user.id,
      type: 'LIABILITY',
      currency: 'NGN',
    },
    update: {},
  });

  for (const wallet of WALLETS) {
    const account = await prisma.ledgerAccount.upsert({
      where: { code: savingsAccountCode(user.id, wallet.id) },
      create: {
        code: savingsAccountCode(user.id, wallet.id),
        ownerType: 'USER',
        ownerId: user.id,
        type: 'LIABILITY',
        currency: 'NGN',
      },
      update: {},
    });
    await prisma.savingsWallet.upsert({
      where: { id: wallet.id },
      create: {
        id: wallet.id,
        userId: user.id,
        name: wallet.name,
        type: wallet.type,
        purpose: wallet.purpose,
        targetKobo: wallet.targetKobo,
        ledgerAccountId: account.id,
      },
      update: {
        name: wallet.name,
        type: wallet.type,
        purpose: wallet.purpose,
        targetKobo: wallet.targetKobo,
        archivedAt: null,
      },
    });
  }

  const beneficiaries = [];
  for (const beneficiary of BENEFICIARIES) {
    beneficiaries.push(
      await prisma.beneficiary.upsert({
        where: {
          userId_bankCode_accountNumber: {
            userId: user.id,
            bankCode: beneficiary.bankCode,
            accountNumber: beneficiary.accountNumber,
          },
        },
        create: {
          userId: user.id,
          ...beneficiary,
          resolutionAt: new Date(),
          status: 'ACTIVE',
        },
        update: { ...beneficiary, status: 'ACTIVE' },
      }),
    );
  }

  await prisma.splitRule.deleteMany({ where: { userId: user.id } });
  await prisma.splitRule.createMany({
    data: [
      {
        userId: user.id,
        name: 'Rent',
        kind: 'FIXED',
        fixedAmountKobo: 5_000_000n,
        destinationType: 'SAVINGS',
        savingsWalletId: WALLETS[0]?.id,
        priority: 1,
      },
      {
        userId: user.id,
        name: 'Mother support',
        kind: 'FIXED',
        fixedAmountKobo: 10_000_000n,
        destinationType: 'BENEFICIARY',
        beneficiaryId: beneficiaries[0]?.id,
        priority: 2,
      },
      {
        userId: user.id,
        name: 'Brother 10%',
        kind: 'PERCENT',
        percentBps: 1000,
        destinationType: 'BENEFICIARY',
        beneficiaryId: beneficiaries[1]?.id,
        priority: 3,
      },
      {
        userId: user.id,
        name: 'Emergency 10%',
        kind: 'PERCENT',
        percentBps: 1000,
        destinationType: 'SAVINGS',
        savingsWalletId: WALLETS[1]?.id,
        priority: 4,
      },
    ],
  });

  await prisma.paySchedule.upsert({
    where: { userId: user.id },
    create: {
      userId: user.id,
      dayOfMonth: 25,
      enabled: true,
      nextRunAt: nextRunAt(25, new Date()),
      timezone: 'Africa/Lagos',
    },
    update: { dayOfMonth: 25, enabled: true, nextRunAt: nextRunAt(25, new Date()) },
  });

  const existingPayIn = await prisma.payIn.findUnique({
    where: { providerTransactionId: 'seed_payin_demo' },
  });

  if (!existingPayIn) {
    const occurredAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const journal = payInJournal({
      reference: 'seed:payin:demo',
      payInId: 'seed_payin_demo',
      occurredAt,
      grossKobo: DEMO.grossKobo,
      providerFeeKobo: DEMO.providerFeeKobo,
      netKobo: DEMO.netKobo,
      collectionAccountCode: collectionAccountCode(user.id),
      currency: 'NGN',
    });

    await prisma.$transaction(async (tx) => {
      const accounts = await tx.ledgerAccount.findMany({
        where: {
          code: {
            in: [
              'provider_balance',
              'provider_fee_expense',
              collectionAccountCode(user.id),
            ],
          },
        },
        select: { id: true, code: true },
      });
      const byCode = new Map(accounts.map((account) => [account.code, account.id]));

      await tx.payIn.create({
        data: {
          userId: user.id,
          collectionAccountId: collection.id,
          providerTransactionId: 'seed_payin_demo',
          providerReference: 'seed_va_demo_1',
          grossKobo: DEMO.grossKobo,
          providerFeeKobo: DEMO.providerFeeKobo,
          netKobo: DEMO.netKobo,
          senderName: 'MONIMIFY DEMO',
          senderAccountLast4: '6789',
          senderBankCode: '057',
          source: 'SANDBOX_SIM',
          status: 'RECEIVED',
          occurredAt,
        },
      });

      await tx.journalEntry.create({
        data: {
          kind: journal.kind,
          reference: journal.reference,
          occurredAt: journal.occurredAt,
          metadata: journal.metadata,
          lines: {
            create: journal.postings.map((posting) => {
              const accountId = byCode.get(posting.accountCode);
              if (!accountId) throw new Error(`Missing ledger account ${posting.accountCode}`);
              return {
                accountId,
                direction: posting.direction,
                amountKobo: posting.amountKobo,
                currency: posting.currency,
              };
            }),
          },
        },
      });
    });
  }

  process.stdout.write(
    [
      'Demo seed complete.',
      `  user:       ${DEMO.email} (${DEMO.clerkUserId})`,
      `  collection: ${collection.bankName} ${DEMO.collectionNumber}`,
      `  balance:    ${formatKobo(DEMO.grossKobo)}`,
      `  wallets:    ${WALLETS.map((wallet) => wallet.name).join(', ')}`,
      `  rules:      ${4} enabled`,
      '',
    ].join('\n'),
  );
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`Seed failed: ${error instanceof Error ? error.message : 'unknown'}\n`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
