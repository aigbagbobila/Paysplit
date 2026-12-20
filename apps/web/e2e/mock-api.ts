import type { Page, Route } from '@playwright/test';

interface State {
  employer: string | null;
  salaryKobo: string | null;
  payday: number | null;
  kyc: 'NOT_STARTED' | 'VERIFIED';
  collection: boolean;
  wallets: Array<{
    id: string;
    name: string;
    type: string;
    purpose: string | null;
    targetKobo: string | null;
    balanceKobo: string;
    progressBps: number | null;
    createdAt: string;
  }>;
  beneficiaries: Array<{
    id: string;
    label: string;
    bankCode: string;
    bankName: string;
    maskedAccountNumber: string;
    resolvedAccountName: string;
    status: string;
  }>;
  rules: Array<{
    id: string;
    name: string;
    kind: 'FIXED' | 'PERCENT';
    fixedAmountKobo: string | null;
    percentBps: number | null;
    destinationType: 'SAVINGS' | 'BENEFICIARY';
    priority: number;
    enabled: boolean;
    beneficiary: {
      id: string;
      label: string;
      resolvedAccountName: string;
      bankName: string;
      maskedAccountNumber: string;
    } | null;
    savingsWallet: { id: string; name: string } | null;
  }>;
  schedule: { dayOfMonth: number; enabled: boolean; nextRunAt: string; timezone: string } | null;
  simulated: string | null;
  splitDone: boolean;
  transferStatus: 'FAILED' | 'SUCCEEDED';
  transferRetries: number;
}

function freshState(): State {
  return {
    employer: null,
    salaryKobo: null,
    payday: null,
    kyc: 'NOT_STARTED',
    collection: false,
    wallets: [],
    beneficiaries: [],
    rules: [],
    schedule: null,
    simulated: null,
    splitDone: false,
    transferStatus: 'FAILED',
    transferRetries: 0,
  };
}

const SIGN_IN = 'http://localhost:3001';

function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    headers: {
      'access-control-allow-origin': 'http://127.0.0.1:3100',
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'Authorization, Content-Type, Idempotency-Key',
      'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
    },
    body: body === undefined ? '' : JSON.stringify(body),
  });
}

function profile(state: State) {
  const done = [
    Boolean(state.employer && state.salaryKobo),
    state.kyc === 'VERIFIED',
    state.collection,
    state.wallets.length > 0,
    state.beneficiaries.length > 0,
    state.rules.length > 0,
    state.schedule !== null,
  ];
  return {
    email: 'demo@paysplit.test',
    fullName: 'Demo User',
    phone: null,
    employerName: state.employer,
    expectedSalaryKobo: state.salaryKobo,
    expectedPayday: state.payday,
    verificationCountry: 'NG',
    verificationLocation: 'Lagos',
    onboardingStatus: done.every(Boolean) ? 'COMPLETE' : 'IN_PROGRESS',
    onboardingStep: state.kyc === 'VERIFIED' ? (done.every(Boolean) ? 'COMPLETE' : 'FINANCIAL_SETUP') : 'IDENTITY',
    progress: { completed: done.filter(Boolean).length, total: done.length, percentBps: Math.round((done.filter(Boolean).length / done.length) * 10000) },
  };
}

function checklist(state: State) {
  const items = [
    { key: 'profile', label: 'Profile details', complete: Boolean(state.employer), detail: 'Employer and phone' },
    { key: 'kyc', label: 'Identity verification', complete: state.kyc === 'VERIFIED', detail: 'BVN/NIN with liveness' },
    { key: 'collection_account', label: 'Collection account', complete: state.collection, detail: 'Dedicated virtual account' },
    { key: 'first_wallet', label: 'First savings wallet', complete: state.wallets.length > 0, detail: 'Where savings go' },
    { key: 'first_beneficiary', label: 'First recipient', complete: state.beneficiaries.length > 0, detail: 'People you pay' },
    { key: 'first_rule', label: 'First split rule', complete: state.rules.length > 0, detail: 'How salary is split' },
    { key: 'schedule_payday', label: 'Payday schedule', complete: state.schedule !== null, detail: 'Automatic catch-up day' },
  ];
  const completed = items.filter((item) => item.complete).length;
  return {
    items,
    completed,
    total: items.length,
    percentBps: Math.round((completed / items.length) * 10000),
    onboardingStep: profile(state).onboardingStep,
    canDisburse: state.kyc === 'VERIFIED',
    disbursementNotice: state.kyc === 'VERIFIED' ? 'Verified.' : 'Verify your identity before payouts.',
  };
}

function collection(state: State) {
  if (!state.collection) return null;
  const balance = state.splitDone ? '5000000' : state.simulated ? '60000000' : '0';
  return {
    status: 'ACTIVE',
    providerReference: 'ps_col_demo',
    accountName: 'PAYSPLIT / DEMO USER',
    bankName: 'Wema Bank',
    bankCode: '035',
    accountNumber: '9012345678',
    balanceKobo: balance,
    provisionedAt: '2026-12-16T10:00:00.000Z',
  };
}

function transactions(state: State) {
  const items: Array<Record<string, unknown>> = [];
  if (state.simulated) {
    items.push({
      id: 'payin-1',
      type: 'PAY_IN',
      direction: 'CREDIT',
      status: 'RECEIVED',
      amountKobo: '60000000',
      occurredAt: '2026-12-17T09:00:00.000Z',
      description: 'Salary credit',
      providerReference: 'PS-RECEIPT-0001',
      destination: { type: 'COLLECTION', id: null, name: 'Wema Bank' },
      payInId: 'payin-1',
      transferId: null,
      splitRunId: state.splitDone ? 'run-1' : null,
      splitRunItemId: null,
    });
  }
  if (state.splitDone) {
    items.push({
      id: 'transfer-1',
      type: 'TRANSFER',
      direction: 'DEBIT',
      status: state.transferStatus,
      amountKobo: '10000000',
      occurredAt: '2026-12-17T09:01:00.000Z',
      description: 'Mother',
      providerReference: 'trf-ref-1',
      destination: { type: 'BENEFICIARY', id: 'ben-1', name: 'Mother', maskedAccountNumber: '••••••1234' },
      payInId: 'payin-1',
      transferId: 'transfer-1',
      splitRunId: 'run-1',
      splitRunItemId: 'item-1',
    });
  }
  return { items, nextCursor: null };
}

function transactionDetail(state: State, id: string) {
  const feed = transactions(state);
  const tx = feed.items.find((item) => item.id === id) ?? feed.items[0];
  if (!tx) return { transaction: null, timeline: [], ledgerEntries: [] };
  return {
    transaction: tx,
    timeline: [
      { status: String(tx.status), at: '2026-12-17T09:01:00.000Z', note: 'Recorded' },
    ],
    ledgerEntries: [],
  };
}

function rulesResponse(state: State) {
  return state.rules.map((rule) => ({
    ...rule,
    beneficiary:
      rule.destinationType === 'BENEFICIARY' && state.beneficiaries[0]
        ? {
            id: state.beneficiaries[0].id,
            label: state.beneficiaries[0].label,
            resolvedAccountName: state.beneficiaries[0].resolvedAccountName,
            bankName: state.beneficiaries[0].bankName,
            maskedAccountNumber: state.beneficiaries[0].maskedAccountNumber,
          }
        : null,
    savingsWallet:
      rule.destinationType === 'SAVINGS' && state.wallets[0]
        ? { id: state.wallets[0].id, name: state.wallets[0].name }
        : null,
  }));
}

function dashboard(state: State) {
  const col = collection(state);
  const walletTotal = state.splitDone && state.wallets[0] ? '5000000' : '0';
  return {
    collection: col
      ? {
          status: col.status,
          accountName: col.accountName,
          bankName: col.bankName,
          maskedAccountNumber: '••••••5678',
          balanceKobo: col.balanceKobo,
        }
      : null,
    savings: { totalKobo: walletTotal, wallets: state.wallets },
    totalWalletBalanceKobo: walletTotal,
    schedule: state.schedule,
    nextExpectedSplitDate: state.schedule?.nextRunAt ?? null,
    salary: {
      employerName: state.employer,
      expectedSalaryKobo: state.salaryKobo,
      expectedPayday: state.payday,
      lastPayInId: state.simulated ? 'payin-1' : null,
      lastSalaryKobo: state.simulated ? '60000000' : null,
      lastSalaryOccurredAt: state.simulated ? '2026-12-17T09:00:00.000Z' : null,
    },
    salaryDistribution: state.splitDone
      ? {
          payInId: 'payin-1',
          occurredAt: '2026-12-17T09:00:00.000Z',
          grossKobo: '60000000',
          items: [
            {
              destinationType: 'BENEFICIARY',
              destinationId: 'ben-1',
              ruleName: 'Mother',
              label: 'Mother',
              amountKobo: '10000000',
              shareBps: 1667,
            },
          ],
          remainderKobo: '5000000',
          remainderBps: 833,
        }
      : null,
    cashFlow: {
      last30Days: {
        inflowKobo: state.simulated ? '60000000' : '0',
        outflowKobo: state.splitDone ? '10000000' : '0',
        netKobo: state.simulated ? (state.splitDone ? '50000000' : '60000000') : '0',
      },
      last90Days: {
        inflowKobo: state.simulated ? '60000000' : '0',
        outflowKobo: state.splitDone ? '10000000' : '0',
        netKobo: state.simulated ? (state.splitDone ? '50000000' : '60000000') : '0',
      },
      lastSalary: state.simulated
        ? {
            payInId: 'payin-1',
            occurredAt: '2026-12-17T09:00:00.000Z',
            grossKobo: '60000000',
            netKobo: '60000000',
            outflowKobo: state.splitDone ? '10000000' : '0',
          }
        : null,
    },
    recentRuns: state.splitDone
      ? [
          {
            id: 'run-1',
            status: state.transferStatus === 'FAILED' ? 'FAILED' : 'COMPLETED',
            grossKobo: '60000000',
            allocatedKobo: '10000000',
            remainderKobo: '50000000',
            triggeredBy: 'PAY_IN',
            startedAt: '2026-12-17T09:00:01.000Z',
            finishedAt: '2026-12-17T09:00:02.000Z',
            createdAt: '2026-12-17T09:00:01.000Z',
            items: [],
          },
        ]
      : [],
    recentPayIns: state.simulated
      ? [
          {
            id: 'payin-1',
            providerReference: 'PS-RECEIPT-0001',
            grossKobo: '60000000',
            providerFeeKobo: '0',
            netKobo: '60000000',
            senderName: 'PaySplit Demo (simulated)',
            senderAccountLast4: null,
            senderBankCode: null,
            source: 'SANDBOX_SIM',
            status: 'RECEIVED',
            occurredAt: '2026-12-17T09:00:00.000Z',
          },
        ]
      : [],
  };
}

function buildPreview(state: State, grossKobo: string, rules: Array<Record<string, unknown>>) {
  const gross = BigInt(grossKobo);
  let remaining = gross;
  let halted = false;
  const lines = rules
    .filter((rule) => rule.enabled !== false)
    .map((rule, index) => {
      const isFixed = rule.kind === 'FIXED';
      const requested = isFixed
        ? BigInt(String(rule.fixedAmountKobo ?? '0'))
        : (gross * BigInt(Number(rule.percentBps ?? 0))) / 10000n;
      let status: 'FUNDED' | 'SKIPPED';
      let skipReason: string | undefined;
      if (requested <= 0n) {
        status = 'SKIPPED';
        skipReason = 'ZERO_AMOUNT';
      } else if (!halted && requested <= remaining) {
        status = 'FUNDED';
      } else {
        status = 'SKIPPED';
        skipReason = 'INSUFFICIENT_FUNDS';
        halted = true;
      }
      const amount = status === 'FUNDED' ? requested : 0n;
      remaining -= amount;
      const dest = String(rule.destinationType);
      const wallet = state.wallets[0];
      const ben = state.beneficiaries[0];
      return {
        ruleId: `draft-${String(index)}`,
        ruleName: String(rule.name ?? 'Rule'),
        priority: index + 1,
        kind: String(rule.kind),
        destinationType: dest,
        destination:
          dest === 'SAVINGS'
            ? { type: 'SAVINGS', id: wallet?.id ?? 'w1', name: wallet?.name ?? 'Wallet' }
            : {
                type: 'BENEFICIARY',
                id: ben?.id ?? 'b1',
                label: ben?.label ?? 'Mother',
                bankName: ben?.bankName ?? 'Access Bank',
                maskedAccountNumber: ben?.maskedAccountNumber ?? '••••••1234',
              },
        requestedKobo: requested.toString(),
        amountKobo: amount.toString(),
        status,
        ...(skipReason ? { skipReason } : {}),
      };
    });
  const allocated = gross - remaining;
  return {
    grossKobo: gross.toString(),
    requestedKobo: lines.reduce((sum, line) => sum + BigInt(String(line.requestedKobo)), 0n).toString(),
    allocatedKobo: allocated.toString(),
    remainderKobo: remaining.toString(),
    lines,
    warnings: [],
  };
}

export async function installMockApi(page: Page): Promise<{ state: State }> {
  const state = freshState();

  await page.addInitScript(() => {
    window.localStorage.setItem('paysplit_dev_token', 'dev_e2e_token');
  });

  await page.route(`${SIGN_IN}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (method === 'OPTIONS') {
      await json(route, 204, undefined);
      return;
    }

    const body =
      method === 'GET' || method === 'DELETE'
        ? {}
        : ((request.postDataJSON() as Record<string, unknown>) ?? {});

    // Health/docs are not needed.
    if (path === '/health') return json(route, 200, { ok: true });

    if (path === '/profile') {
      if (method === 'PATCH') {
        if (typeof body.employerName === 'string') state.employer = body.employerName;
        if (typeof body.expectedSalaryKobo === 'string') state.salaryKobo = body.expectedSalaryKobo;
        if (typeof body.expectedPayday === 'number') {
          state.payday = body.expectedPayday;
          state.schedule = {
            dayOfMonth: body.expectedPayday,
            enabled: true,
            nextRunAt: '2027-01-25T08:00:00.000Z',
            timezone: 'Africa/Lagos',
          };
        }
        return json(route, 200, profile(state));
      }
      return json(route, 200, profile(state));
    }
    if (path === '/onboarding/checklist') return json(route, 200, checklist(state));
    if (path === '/kyc/options') {
      return json(route, 200, {
        supported: [
          { idType: 'BVN', label: 'Bank Verification Number', country: 'NG' },
          { idType: 'NIN', label: 'National Identification Number', country: 'NG' },
        ],
        unsupported: [
          { idType: 'PASSPORT', label: 'International passport', reason: 'Not supported yet' },
          { idType: 'DRIVERS_LICENCE', label: "Driver's licence", reason: 'Not supported yet' },
        ],
        livenessRequired: true,
      });
    }
    if (path === '/kyc/verifications/me') {
      return json(route, 200, {
        status: state.kyc,
        idType: state.kyc === 'VERIFIED' ? 'BVN' : null,
        idLast4: state.kyc === 'VERIFIED' ? '2222' : null,
        failureReason: null,
        submittedAt: state.kyc === 'VERIFIED' ? '2026-12-17T08:00:00.000Z' : null,
        decidedAt: state.kyc === 'VERIFIED' ? '2026-12-17T08:00:05.000Z' : null,
      });
    }
    if (path === '/kyc/verifications' && method === 'POST') {
      state.kyc = 'VERIFIED';
      state.collection = true;
      return json(route, 201, {
        status: 'VERIFIED',
        idType: String(body.idType ?? 'BVN'),
        idLast4: '2222',
        failureReason: null,
        submittedAt: '2026-12-17T08:00:00.000Z',
        decidedAt: '2026-12-17T08:00:05.000Z',
      });
    }
    if (path === '/accounts/collection') {
      if (method === 'POST') {
        state.collection = true;
        return json(route, 201, collection(state));
      }
      return json(route, 200, collection(state));
    }
    if (path === '/accounts/savings') {
      if (method === 'POST') {
        const wallet = {
          id: `wallet-${String(state.wallets.length + 1)}`,
          name: String(body.name ?? 'Wallet'),
          type: String(body.type ?? 'SAVINGS'),
          purpose: (body.purpose as string | null) ?? null,
          targetKobo: (body.targetKobo as string | null) ?? null,
          balanceKobo: '0',
          progressBps: null,
          createdAt: '2026-12-17T08:00:00.000Z',
        };
        state.wallets.push(wallet);
        return json(route, 201, wallet);
      }
      return json(route, 200, state.wallets);
    }
    if (path === '/banks') {
      return json(route, 200, [
        { code: '044', name: 'Access Bank', logoUrl: null },
        { code: '035', name: 'Wema Bank', logoUrl: null },
      ]);
    }
    if (path === '/beneficiaries') {
      if (method === 'POST') {
        const ben = {
          id: 'ben-1',
          label: String(body.label || 'Mother'),
          bankCode: String(body.bankCode ?? '044'),
          bankName: 'Access Bank',
          maskedAccountNumber: '••••••1234',
          resolvedAccountName: 'ADA LOVELACE',
          status: 'ACTIVE',
        };
        state.beneficiaries.push(ben);
        return json(route, 201, ben);
      }
      return json(route, 200, state.beneficiaries);
    }
    if (path === '/split-rules') {
      if (method === 'PUT') {
        const rules = (body.rules as Array<Record<string, unknown>>) ?? [];
        const saved = rules.map((rule, index) => ({
          id: `rule-${String(index + 1)}`,
          name: String(rule.name ?? 'Rule'),
          kind: (rule.kind as 'FIXED' | 'PERCENT') ?? 'PERCENT',
          fixedAmountKobo: (rule.fixedAmountKobo as string | null) ?? null,
          percentBps: (rule.percentBps as number | null) ?? null,
          destinationType: (rule.destinationType as 'SAVINGS' | 'BENEFICIARY') ?? 'SAVINGS',
          priority: index + 1,
          enabled: rule.enabled !== false,
          beneficiary: null,
          savingsWallet: null,
        }));
        state.rules = saved;
        return json(route, 200, rulesResponse(state));
      }
      return json(route, 200, rulesResponse(state));
    }
    if (path === '/split-rules/preview' && method === 'POST') {
      return json(route, 200, buildPreview(state, String(body.grossKobo ?? '0'), (body.rules as Array<Record<string, unknown>>) ?? []));
    }
    if (path === '/split-schedule') {
      if (method === 'PUT') {
        const day = Number(body.dayOfMonth ?? 25);
        state.payday = day;
        state.schedule = {
          dayOfMonth: day,
          enabled: body.enabled !== false,
          nextRunAt: '2027-01-25T08:00:00.000Z',
          timezone: 'Africa/Lagos',
        };
        return json(route, 200, state.schedule);
      }
      return json(route, 200, state.schedule);
    }
    if (path === '/splits/run' && method === 'POST') {
      if (state.kyc !== 'VERIFIED') {
        return json(route, 403, { code: 'KYC_REQUIRED', message: 'Verify your identity before payouts.' });
      }
      if (state.splitDone) {
        return json(route, 400, {
          code: 'ALREADY_SPLIT',
          message: 'This salary has already been split.',
        });
      }
      state.splitDone = true;
      return json(route, 202, {
        id: 'run-1',
        status: state.transferStatus === 'FAILED' ? 'FAILED' : 'COMPLETED',
        grossKobo: '60000000',
        allocatedKobo: '10000000',
        remainderKobo: '50000000',
        triggeredBy: 'MANUAL',
        startedAt: '2026-12-17T09:00:01.000Z',
        finishedAt: '2026-12-17T09:00:02.000Z',
        createdAt: '2026-12-17T09:00:01.000Z',
        items: [],
      });
    }
    if (path === '/splits/runs') {
      return json(route, 200, dashboard(state).recentRuns);
    }
    if (path === '/dashboard') return json(route, 200, dashboard(state));
    if (path === '/transactions') return json(route, 200, transactions(state));
    if (path.startsWith('/transactions/')) {
      return json(route, 200, transactionDetail(state, decodeURIComponent(path.split('/')[2] ?? '')));
    }
    if (path === '/notifications') {
      return json(route, 200, {
        items: [
          {
            id: 'notif-1',
            type: 'PAY_IN_RECEIVED',
            title: 'Salary received (simulated)',
            body: '₦600,000 was simulated for this demo. No provider funds moved.',
            metadata: { payInId: 'payin-1' },
            readAt: null,
            createdAt: '2026-12-17T09:00:00.000Z',
          },
        ],
        unread: 1,
      });
    }
    if (path === '/notifications/preferences') {
      return json(route, 200, {
        splitCompleted: true,
        transferFailed: true,
        kycResult: true,
        payInReceived: true,
        ruleChanged: true,
        emailEnabled: false,
      });
    }
    if (path === '/settings') {
      return json(route, 200, {
        email: 'demo@paysplit.test',
        fullName: 'Demo User',
        phone: null,
        onboardingStatus: profile(state).onboardingStatus,
      });
    }
    if (path === '/sandbox/status') return json(route, 200, { enabled: true, demoOnly: true });
    if (path === '/sandbox/pay-ins/simulate' && method === 'POST') {
      state.simulated = String(body.grossKobo ?? '60000000');
      state.splitDone = true;
      return json(route, 202, {
        simulated: true,
        demoOnly: true,
        providerFundsMoved: false,
        payInId: 'payin-1',
        duplicate: false,
        ignored: false,
        message: 'Demo-only simulated credit (no provider funds moved).',
      });
    }
    if (path === '/transfers/transfer-1/refresh' && method === 'POST') {
      state.transferRetries += 1;
      state.transferStatus = 'SUCCEEDED';
      return json(route, 200, { id: 'transfer-1', status: 'SUCCEEDED' });
    }
    if (path.endsWith('/receipt.pdf')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: { 'access-control-allow-origin': 'http://127.0.0.1:3100' },
        body: '%PDF-1.4\n% mock receipt\n',
      });
      return;
    }
    if (path.endsWith('/receipt')) {
      return json(route, 200, {
        receiptNumber: 'PS-RECEIPT-0001',
        issuedAt: '2026-12-17T09:00:00.000Z',
        payIn: {
          id: 'payin-1',
          providerReference: 'PS-RECEIPT-0001',
          grossKobo: '60000000',
          providerFeeKobo: '0',
          netKobo: '60000000',
          currency: 'NGN',
          senderName: 'PaySplit Demo (simulated)',
          senderAccountLast4: null,
          status: 'RECEIVED',
          occurredAt: '2026-12-17T09:00:00.000Z',
        },
        splitRun: { id: 'run-1', status: 'COMPLETED', allocatedKobo: '10000000', remainderKobo: '50000000' },
      });
    }
    if (path.startsWith('/statements/transactions.')) {
      await route.fulfill({
        status: 200,
        contentType: path.endsWith('.csv') ? 'text/csv' : 'application/pdf',
        headers: { 'access-control-allow-origin': 'http://127.0.0.1:3100' },
        body: path.endsWith('.csv') ? 'reference,type\n' : '%PDF-1.4\n',
      });
      return;
    }

    return json(route, 404, { code: 'NOT_FOUND', message: `Unhandled mock route ${method} ${path}` });
  });

  return { state };
}
