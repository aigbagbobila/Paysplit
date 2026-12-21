import { test, expect } from '@playwright/test';
import { installMockApi } from './mock-api';

/** 1x1 transparent PNG used as the selfie upload. */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

test.describe('PaySplit flows (mocked API)', () => {
  test('onboarding, KYC, salary setup, rule preview, simulate salary, split, transaction and receipt', async ({
    page,
  }) => {
    await installMockApi(page);

    // Start on the onboarding checklist.
    await page.goto('/onboarding');
    await expect(page.getByRole('heading', { name: 'Setup & Verification' })).toBeVisible();

    // Go through KYC: intro -> location -> details -> selfie -> verified.
    await page.goto('/onboarding/kyc');
    await page.getByRole('button', { name: /Start Verification/i }).click();
    await page.getByLabel('State of residence').selectOption('Lagos');
    await page.getByLabel('City or town').fill('Ikeja');
    await page.getByRole('button', { name: /Save and continue/i }).click();

    await page.getByLabel(/BVN number/i).fill('22222222222');
    await page.getByRole('button', { name: /Continue to selfie/i }).click();

    await page.getByLabel('Upload selfie').setInputFiles({
      name: 'selfie.png',
      mimeType: 'image/png',
      buffer: Buffer.from(PNG_BASE64, 'base64'),
    });
    await expect(page.getByAltText('Selfie preview')).toBeVisible();
    await page.getByRole('button', { name: /Verify Identity/i }).click();
    await expect(page.getByRole('heading', { name: 'Identity Verified' })).toBeVisible();

    // Back to the onboarding checklist: collection account is ready after KYC.
    await page.getByRole('link', { name: /View setup checklist/i }).click();
    await expect(page.getByRole('heading', { name: 'Setup & Verification' })).toBeVisible();

    // Stage 2 salary setup: income -> wallet -> recipient -> rule.
    await page.getByRole('button', { name: /Start salary setup|Continue setup|Review setup/i }).click();
    await page.getByLabel('Employer name').fill('Acme Ltd');
    await page.getByLabel(/Monthly salary/i).fill('600000');
    await page.getByRole('button', { name: /Save and continue/i }).click();

    await page.getByLabel('Wallet name').fill('Rent');
    await page.getByRole('button', { name: /Create wallet/i }).click();

    await page.getByLabel('Bank').selectOption('044');
    await page.getByLabel(/Account number/i).fill('0123456789');
    await page.getByLabel(/Label/i).fill('Mother');
    await page.getByRole('button', { name: /Check name and save/i }).click();
    await expect(page.getByText(/ADA LOVELACE/i).first()).toBeVisible();
    await page.getByRole('button', { name: /Continue to rule/i }).click();

    await page.getByLabel('Rule name').fill('Rent share');
    await page.getByLabel(/Share \(%\)/i).fill('10');
    await page.getByRole('button', { name: /Save rule and finish/i }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    // Split Rules page: preview and save, then verify the live preview renders.
    await page.goto('/split-rules');
    await expect(page.getByRole('heading', { name: 'Split Rules' })).toBeVisible();
    await page.getByLabel('Salary to preview (₦)').fill('600000');
    await expect(page.getByText(/₦60,000/).first()).toBeVisible();

    // Save rules and confirm the saved list renders.
    const saveButton = page.getByRole('button', { name: /Save rules/i }).first();
    if (await saveButton.isEnabled()) await saveButton.click();
    await expect(page.getByRole('heading', { name: 'Saved rules' })).toBeVisible();

    // Simulate a salary credit (demo-only action).
    await page.getByRole('button', { name: /Simulate salary \(demo\)/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: /Simulate credit/i }).click();
    await expect(page.getByText(/Simulated salary credit created/i).first()).toBeVisible();

    // Transactions feed shows the pay-in and the split payout.
    await page.goto('/transactions');
    await expect(page.getByRole('heading', { name: 'Transactions' })).toBeVisible();
    await expect(page.getByRole('cell', { name: /Mother/ }).first()).toBeVisible();

    // Open the transfer transaction and check the detail timeline + receipt action.
    await page.getByRole('button', { name: 'Mother', exact: true }).click();
    await expect(page.getByText(/Timeline|Ledger entries/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Retry failed item|Refresh status/i })).toBeVisible();
  });

  test('deleting a saved rule persists after a page refresh', async ({ page }) => {
    const { state } = await installMockApi(page);
    state.kyc = 'VERIFIED';
    state.collection = true;
    state.wallets.push({
      id: 'wallet-1',
      name: 'Rent',
      type: 'SAVINGS',
      purpose: null,
      targetKobo: null,
      balanceKobo: '0',
      progressBps: null,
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
    state.rules.push(
      {
        id: 'rule-1',
        name: 'Rent',
        kind: 'FIXED',
        fixedAmountKobo: '5000000',
        percentBps: null,
        destinationType: 'SAVINGS',
        priority: 1,
        enabled: true,
        beneficiary: null,
        savingsWallet: null,
      },
      {
        id: 'rule-2',
        name: 'Mother',
        kind: 'PERCENT',
        fixedAmountKobo: null,
        percentBps: 1000,
        destinationType: 'BENEFICIARY',
        priority: 2,
        enabled: true,
        beneficiary: null,
        savingsWallet: null,
      },
    );

    await page.goto('/split-rules');
    await expect(page.getByRole('heading', { name: 'Split Rules' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove Mother' })).toBeVisible();

    // Deleting a saved rule saves immediately; no separate Save click is needed.
    await page.getByRole('button', { name: 'Remove Mother' }).click();
    await expect(page.getByText(/Rule deleted/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove Mother' })).toHaveCount(0);
    const savedCard = page.locator('section[aria-labelledby="saved-heading"]');
    await expect(savedCard.getByText(/Mother/)).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Split Rules' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove Rent' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove Mother' })).toHaveCount(0);
    await expect(savedCard.getByText(/Mother/)).toHaveCount(0);

    // Deleting the last rule also persists across a refresh.
    await page.getByRole('button', { name: 'Remove Rent' }).click();
    await expect(page.getByText(/No split rules yet/i)).toBeVisible();
    await expect(savedCard.getByText(/Nothing saved yet/i)).toBeVisible();
    await page.reload();
    await expect(page.getByText(/No split rules yet/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Remove / })).toHaveCount(0);
  });

  test('liveness selfie can be captured from the camera', async ({ page }) => {
    await installMockApi(page);
    await page.goto('/onboarding/kyc');
    await page.getByRole('button', { name: /Start Verification/i }).click();
    await page.getByLabel('State of residence').selectOption('Lagos');
    await page.getByLabel('City or town').fill('Ikeja');
    await page.getByRole('button', { name: /Save and continue/i }).click();
    await page.getByLabel(/BVN number/i).fill('22222222222');
    await page.getByRole('button', { name: /Continue to selfie/i }).click();

    await page.getByRole('button', { name: /Take selfie/i }).click();
    const capture = page.getByRole('button', { name: /Capture photo/i });
    await expect(capture).toBeEnabled();
    await capture.click();
    await expect(page.getByAltText('Selfie preview')).toBeVisible();

    await page.getByRole('button', { name: /Verify Identity/i }).click();
    await expect(page.getByRole('heading', { name: 'Identity Verified' })).toBeVisible();
  });

  test('failed transfer can be retried from the transaction drawer', async ({ page }) => {
    const { state } = await installMockApi(page);
    state.kyc = 'VERIFIED';
    state.collection = true;
    state.employer = 'Acme Ltd';
    state.salaryKobo = '60000000';
    state.payday = 25;
    state.simulated = '60000000';
    state.splitDone = true;
    state.transferStatus = 'FAILED';
    state.wallets.push({
      id: 'wallet-1',
      name: 'Rent',
      type: 'SAVINGS',
      purpose: null,
      targetKobo: null,
      balanceKobo: '5000000',
      progressBps: null,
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

    await page.goto('/transactions');
    await page.getByRole('button', { name: 'Mother', exact: true }).click();

    const retry = page.getByRole('button', { name: /Retry failed item/i });
    await expect(retry).toBeVisible();
    await retry.click();

    await expect(page.getByText(/Payout status refreshed/i).first()).toBeVisible();
    expect(state.transferRetries).toBeGreaterThan(0);
  });
});
