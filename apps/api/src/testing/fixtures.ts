import { AccountsService } from '../accounts/accounts.service';
import { AuditService } from '../audit/audit.service';
import type { Env } from '../config/env';
import { LedgerService } from '../ledger/ledger.service';
import { collectionAccountCode } from '../ledger/postings';
import { EmailService } from '../notifications/email.service';
import type { EmailMessage } from '../notifications/email.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PayInsService } from '../payins/payins.service';
import type { PrismaService } from '../prisma/prisma.service';
import type {
  CreateTransferInput,
  HepaidBalance,
  HepaidClient,
  HepaidTransaction,
  HepaidTransfer,
  PagedResult,
} from '../providers/hepaid/hepaid.client';
import { DashboardService } from '../dashboard/dashboard.service';
import { ProfileService } from '../profile/profile.service';
import { SettingsService } from '../settings/settings.service';
import { StatementsService } from '../statements/statements.service';
import { TransactionsService } from '../transactions/transactions.service';
import { BeneficiariesService } from '../beneficiaries/beneficiaries.service';
import { BanksService } from '../banks/banks.service';
import { BalanceReconcilerService } from '../jobs/balance-reconciler.service';
import { JobQueueService } from '../jobs/job-queue.service';
import { PayInPollerService } from '../jobs/payin-poller.service';
import { TransferReconcilerService } from '../jobs/transfer-reconciler.service';
import { WorkerService } from '../jobs/worker.service';
import { SchedulerService } from '../splits/scheduler.service';
import { SplitEngineService } from '../splits/engine.service';
import { RulesService } from '../splits/rules.service';
import { TransfersService } from '../transfers/transfers.service';
import { WebhookEventsService } from '../webhooks/webhook-events.service';
import type { TestDatabase } from './db-harness';

/** Minimal in-memory HePaid double; the database and ledger stay real. */
export class FakeHepaidClient implements HepaidClient {
  createTransferImpl: (
    input: CreateTransferInput,
    idempotencyKey: string,
  ) => Promise<HepaidTransfer> = async (input) => ({
    id: `hp_${input.reference}`,
    reference: input.reference,
    status: 'Succeeded',
    amount: input.amount,
    fee: 5_000,
    currency: 'NGN',
    recipient: input.recipient,
    failureReason: null,
  });

  getTransferImpl: (reference: string) => Promise<HepaidTransfer> = async (reference) => ({
    id: `hp_${reference}`,
    reference,
    status: 'Succeeded',
    amount: 0,
    fee: 5_000,
    currency: 'NGN',
    recipient: { bankCode: '057', accountNumber: '0000000000', accountName: 'TEST' },
    failureReason: null,
  });

  resolveBankAccountImpl = async (input: {
    currency: 'NGN';
    bankCode: string;
    accountNumber: string;
  }) => ({
    bankCode: input.bankCode,
    accountNumber: input.accountNumber,
    accountName: 'TEST RECIPIENT',
    bankName: 'Test Bank',
  });

  listCreditsImpl: () => Promise<PagedResult<HepaidTransaction>> = async () => ({
    items: [],
    page: 1,
    pageSize: 50,
    totalCount: 0,
  });
  getBalancesImpl: () => Promise<HepaidBalance[]> = async () => [
    { currency: 'NGN', mode: 'Test', available: 0, inTransit: 0 },
  ];

  createTransferCalls: Array<{ input: CreateTransferInput; idempotencyKey: string }> = [];

  async createVirtualAccount(): Promise<never> {
    throw new Error('not used in this test');
  }
  async getVirtualAccount(): Promise<never> {
    throw new Error('not used in this test');
  }
  async listCredits(reference: string, page: number, pageSize: number) {
    void reference;
    void page;
    void pageSize;
    return this.listCreditsImpl();
  }
  async getBalances() {
    return this.getBalancesImpl();
  }
  async listBanks() {
    return [{ code: '057', name: 'Zenith Bank', logoUrl: null }];
  }
  async resolveBankAccount(input: { currency: 'NGN'; bankCode: string; accountNumber: string }) {
    return this.resolveBankAccountImpl(input);
  }
  async createTransfer(input: CreateTransferInput, idempotencyKey: string) {
    this.createTransferCalls.push({ input, idempotencyKey });
    return this.createTransferImpl(input, idempotencyKey);
  }
  async getTransfer(reference: string) {
    return this.getTransferImpl(reference);
  }
}

export interface TestFixture {
  db: TestDatabase;
  prisma: PrismaService;
  hepaid: FakeHepaidClient;
  emails: EmailMessage[];
  ledger: LedgerService;
  notifications: NotificationsService;
  accounts: AccountsService;
  beneficiaries: BeneficiariesService;
  rules: RulesService;
  transfers: TransfersService;
  engine: SplitEngineService;
  payIns: PayInsService;
  webhooks: WebhookEventsService;
  scheduler: SchedulerService;
  settings: SettingsService;
  statements: StatementsService;
  profile: ProfileService;
  transactions: TransactionsService;
  dashboard: DashboardService;
  jobs: JobQueueService;
  worker: WorkerService;
  transferReconciler: TransferReconcilerService;
  payInPoller: PayInPollerService;
  balanceReconciler: BalanceReconcilerService;
}

export const TEST_ENV = {
  HEPAID_FEE_ESTIMATE_KOBO: 5_000n,
  ENABLE_WORKERS: false,
  WORKER_INTERVAL_MS: 1_000,
  JOB_RETENTION_DAYS: 7,
  WEBHOOK_EVENT_RETENTION_DAYS: 30,
} as unknown as Env;

export function buildFixture(db: TestDatabase): TestFixture {
  const prisma = db.prisma as unknown as PrismaService;
  const hepaid = new FakeHepaidClient();
  const emails: EmailMessage[] = [];
  const emailService = {
    send: async (message: EmailMessage) => {
      emails.push(message);
    },
  } as unknown as EmailService;

  const audit = new AuditService(prisma);
  const ledger = new LedgerService(prisma);
  const notifications = new NotificationsService(prisma, emailService);
  const accounts = new AccountsService(prisma, hepaid, ledger, audit);
  const beneficiaries = new BeneficiariesService(prisma, hepaid, new BanksService(hepaid), audit);
  const rules = new RulesService(prisma, audit, notifications);
  const transfers = new TransfersService(prisma, ledger, hepaid, TEST_ENV, notifications);
  const engine = new SplitEngineService(prisma, ledger, transfers);
  const payIns = new PayInsService(prisma, ledger);
  const jobs = new JobQueueService(prisma);
  const webhooks = new WebhookEventsService(prisma, payIns, transfers, engine, notifications, jobs);
  const scheduler = new SchedulerService(prisma, engine);
  const transferReconciler = new TransferReconcilerService(prisma, hepaid, transfers);
  const payInPoller = new PayInPollerService(prisma, hepaid, payIns, notifications, jobs);
  const balanceReconciler = new BalanceReconcilerService(ledger, audit, hepaid);
  const worker = new WorkerService(
    jobs,
    webhooks,
    engine,
    scheduler,
    transferReconciler,
    payInPoller,
    balanceReconciler,
    TEST_ENV,
  );

  return {
    db,
    prisma,
    hepaid,
    emails,
    ledger,
    notifications,
    accounts,
    beneficiaries,
    rules,
    transfers,
    engine,
    payIns,
    webhooks,
    scheduler,
    settings: new SettingsService(prisma),
    statements: new StatementsService(prisma),
    profile: new ProfileService(prisma),
    transactions: new TransactionsService(prisma),
    dashboard: new DashboardService(prisma, accounts, payIns, engine),
    jobs,
    worker,
    transferReconciler,
    payInPoller,
    balanceReconciler,
  };
}

export async function resetDatabase(db: TestDatabase): Promise<void> {
  await db.exec(`
    TRUNCATE TABLE
      ledger_lines,
      journal_entries,
      webhook_events,
      jobs,
      rate_limit_counters,
      idempotency_keys,
      notifications,
      notification_preferences,
      split_run_items,
      transfers,
      split_runs,
      pay_ins,
      split_rules,
      pay_schedules,
      savings_wallets,
      beneficiaries,
      collection_accounts,
      kyc_verifications,
      audit_logs,
      users
    CASCADE;
    DELETE FROM ledger_accounts WHERE owner_type = 'USER';
  `);
}

let accountCounter = 1000000000;

export interface TestUser {
  id: string;
  email: string;
  collectionId: string;
  providerReference: string;
  walletId: string;
  walletLedgerCode: string;
  beneficiaryId: string;
}

export async function createTestUser(
  fixture: TestFixture,
  name: string,
  options: { withRules?: boolean } = {},
): Promise<TestUser> {
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const user = await fixture.prisma.user.create({
    data: {
      clerkUserId: `clerk_${name}_${suffix}`,
      email: `${name}_${suffix}@paysplit.test`,
      fullName: `Test ${name}`,
      onboardingStatus: 'COMPLETE',
      onboardingStep: 'COMPLETE',
      employerName: 'Test Employer',
      expectedSalaryKobo: 60_000_000n,
      expectedPayday: 25,
      verificationCountry: 'NG',
      verificationLocation: 'Lagos',
    },
  });
  await fixture.prisma.kycVerification.create({
    data: {
      userId: user.id,
      provider: 'dojah',
      providerReference: `kyc_${name}_${suffix}`,
      idType: 'BVN',
      idLast4: '2222',
      status: 'VERIFIED',
      selfieMatchScore: 98.4,
      submittedAt: new Date(),
      decidedAt: new Date(),
    },
  });
  const providerReference = `ps_col_${user.id}`;
  const collection = await fixture.prisma.collectionAccount.create({
    data: {
      userId: user.id,
      provider: 'hepaid',
      providerReference,
      accountName: `Test ${name} - PaySplit`,
      bankName: 'Wema Bank',
      bankCode: '035',
      accountNumber: String(accountCounter++).slice(0, 10),
      status: 'ACTIVE',
      provisionedAt: new Date(),
    },
  });
  await fixture.ledger.ensureUserCollectionAccount(user.id);
  const walletView = await fixture.accounts.createSavings(user.id, 'Rent');
  const wallet = await fixture.prisma.savingsWallet.findUniqueOrThrow({
    where: { id: walletView.id },
    include: { ledgerAccount: { select: { code: true } } },
  });
  const beneficiary = await fixture.prisma.beneficiary.create({
    data: {
      userId: user.id,
      label: 'Mother',
      bankCode: '057',
      bankName: 'Zenith Bank',
      accountNumber: String(accountCounter++).slice(0, 10),
      resolvedAccountName: 'GRACE TEST',
      resolutionAt: new Date(),
      status: 'ACTIVE',
    },
  });

  const testUser: TestUser = {
    id: user.id,
    email: user.email,
    collectionId: collection.id,
    providerReference,
    walletId: wallet.id,
    walletLedgerCode: wallet.ledgerAccount.code,
    beneficiaryId: beneficiary.id,
  };

  if (options.withRules) {
    await fixture.prisma.splitRule.createMany({
      data: [
        {
          userId: user.id,
          name: 'Rent',
          kind: 'FIXED',
          fixedAmountKobo: 5_000_000n,
          destinationType: 'SAVINGS',
          savingsWalletId: testUser.walletId,
          priority: 1,
          enabled: true,
        },
        {
          userId: user.id,
          name: 'Mother support',
          kind: 'FIXED',
          fixedAmountKobo: 10_000_000n,
          destinationType: 'BENEFICIARY',
          beneficiaryId: testUser.beneficiaryId,
          priority: 2,
          enabled: true,
        },
        {
          userId: user.id,
          name: 'Savings 10%',
          kind: 'PERCENT',
          percentBps: 1_000,
          destinationType: 'SAVINGS',
          savingsWalletId: testUser.walletId,
          priority: 3,
          enabled: true,
        },
      ],
    });
  }

  return testUser;
}

export async function creditPayIn(
  fixture: TestFixture,
  user: TestUser,
  options: {
    transactionId?: string;
    grossKobo?: bigint;
    feeKobo?: bigint;
    occurredAt?: Date;
  } = {},
): Promise<{ payInId: string | null; duplicate: boolean }> {
  const grossKobo = options.grossKobo ?? 60_000_000n;
  const feeKobo = options.feeKobo ?? 1_200_000n;
  const result = await fixture.payIns.ingestCredit({
    virtualAccountReference: user.providerReference,
    providerTransactionId:
      options.transactionId ?? `txn_${Date.now()}_${Math.floor(Math.random() * 1e6)}`,
    providerReference: `va_ref_${Math.floor(Math.random() * 1e9)}`,
    grossKobo,
    providerFeeKobo: feeKobo,
    netKobo: grossKobo - feeKobo,
    currency: 'NGN',
    senderName: 'BOLA ADE',
    senderAccountLast4: '6789',
    senderBankCode: '057',
    occurredAt: options.occurredAt ?? new Date(),
    source: 'WEBHOOK',
  });
  return { payInId: result.payInId, duplicate: result.duplicate };
}

export function creditWebhookEvent(
  user: TestUser,
  transactionId: string,
  options: { amountKobo?: number; feeKobo?: number; eventId?: string } = {},
) {
  const gross = options.amountKobo ?? 60_000_000;
  const fee = options.feeKobo ?? 1_200_000;
  return {
    id: options.eventId ?? `evt_${transactionId}`,
    type: 'virtual_account.credited',
    data: {
      transaction: {
        id: transactionId,
        reference: `va-${transactionId}`,
        status: 'Succeeded',
        amountPaid: gross,
        fee,
        currency: 'NGN',
        paidAt: '2026-12-10T09:00:00.000Z',
        sender: {
          accountName: 'BOLA ADE',
          accountNumber: '0123456789',
          bankCode: '057',
        },
      },
      virtualAccount: { reference: user.providerReference },
    },
  };
}

export async function collectionBalance(fixture: TestFixture, userId: string): Promise<bigint> {
  return fixture.ledger.getBalance(collectionAccountCode(userId));
}
