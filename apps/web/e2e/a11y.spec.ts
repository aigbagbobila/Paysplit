import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { installMockApi } from './mock-api';

async function seedReadyState(page: Parameters<typeof installMockApi>[0]) {
  const { state } = await installMockApi(page);
  state.kyc = 'VERIFIED';
  state.collection = true;
  state.employer = 'Acme Ltd';
  state.salaryKobo = '60000000';
  state.payday = 25;
  state.simulated = '60000000';
  state.splitDone = true;
  state.wallets.push({
    id: 'wallet-1',
    name: 'Rent',
    type: 'SAVINGS',
    purpose: null,
    targetKobo: '5000000',
    balanceKobo: '5000000',
    progressBps: 10000,
    createdAt: '2026-12-17T08:00:00.000Z',
  });
  state.beneficiaries.push({
    id: 'ben-1',
    label: 'Mother',
    bankCode: '044',
    bankName: 'Access Bank',
    maskedAccountNumber: '••••••1234',
    resolvedAccountName: 'ADA LOVELACE',
    status: 'ACTIVE',
  });
  state.rules.push({
    id: 'rule-1',
    name: 'Mother',
    kind: 'FIXED',
    fixedAmountKobo: '10000000',
    percentBps: null,
    destinationType: 'BENEFICIARY',
    priority: 1,
    enabled: true,
    beneficiary: null,
    savingsWallet: null,
  });
  return state;
}

const PAGES: Array<{ name: string; path: string; heading: string }> = [
  { name: 'Dashboard', path: '/dashboard', heading: 'Dashboard' },
  { name: 'Split Rules', path: '/split-rules', heading: 'Split Rules' },
  { name: 'Transactions', path: '/transactions', heading: 'Transactions' },
  { name: 'Onboarding', path: '/onboarding', heading: 'Setup & Verification' },
];

for (const entry of PAGES) {
  test(`${entry.name} has no axe WCAG A/AA violations`, async ({ page }) => {
    await seedReadyState(page);
    await page.goto(entry.path);
    await expect(page.getByRole('heading', { name: entry.heading, level: 1 })).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();

    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  });
}
