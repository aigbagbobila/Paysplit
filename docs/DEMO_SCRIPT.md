# Demo Script (3–5 minutes)

Test mode only. No real money moves. This script follows the web UI from sign-up to a failed
payout retry and ends by showing that the ledger adds up.

**Live URL status (2026-12-20, commit `68c26f7`):** web is live at
`https://paysplit-web-live.onrender.com` and API at `https://paysplit-api-live.onrender.com`
(`/health` 200, `/health/auth` `ok: true`). The full test-mode flow is verified live: Clerk
sign-in with the display name shown (Clerk name/username, email-handle fallback), KYC with
in-page camera capture or photo upload verified through the Dojah sandbox, the HePaid bank
list, name enquiry, Wema collection account and a sandbox payout, the simulated salary split
(₦600,000 → ₦60,000 wallet + ₦100,000 payout, ₦440,000 remainder), receipt PDFs, CSV/PDF
statements and in-app notifications. Still unproven live: real SMTP email delivery and a
signed inbound HePaid webhook (this walkthrough uses `Simulate salary (demo)`). The
verification test account is fully onboarded (7/7 checklist) with that completed run.

## Before you start

- Open `https://paysplit-web-live.onrender.com` (live) or `http://localhost:3000` (local).
- Free Render instances sleep after 15 idle minutes; wait about a minute for the first load.
- Use a fresh Clerk test email for the full click-through. The seeded demo record below cannot
  sign in through Clerk because its Clerk id (`demo_clerk_user`) is not a real Clerk user; it is
  for backend/curl demos and database inspection.
- The **Simulate salary (demo)** button only appears when the API has
  `ENABLE_SANDBOX_SIMULATION=true`. For a real sandbox pay-in, send money from Monnify's Bank
  Simulator to the Wema (`035`) collection account (see `docs/DEMO.md`).
- Have a second browser tab on `GET /transactions` or the dashboard for the ledger check.

### Seeded demo account (database seed)

`pnpm db:seed` creates this idempotent record:

| Field              | Value                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------ |
| Email              | `demo@paysplit.test`                                                                                         |
| Full name          | `Ada Obi`                                                                                                    |
| Clerk id           | `demo_clerk_user` (not a real Clerk login)                                                                   |
| KYC                | `VERIFIED`, BVN last four `2222`                                                                             |
| Collection account | Wema Bank `035`, number `9012345678` (fictional)                                                             |
| Wallets            | `Rent` (bills, target ₦50,000), `Emergency fund` (goal, target ₦300,000)                                     |
| Beneficiaries      | `Mother` (Zenith Bank, ••••6789), `Brother` (GTBank, ••••7891) — fictional                                   |
| Rules              | ₦50,000 Rent → wallet, ₦100,000 Mother → beneficiary, 10% Brother → beneficiary, 10% Emergency fund → wallet |
| Schedule           | salary day 25, `Africa/Lagos`                                                                                |
| Seeded credit      | ₦600,000 gross, ₦12,000 fee, ₦588,000 net in the collection account                                          |

The seed leaves one pay-in (`seed_payin_demo`) in `RECEIVED` status with the balance already in
the ledger. A split run is only triggered by a new pay-in, so use the simulator or a real credit
for the demo.

## 1. Sign up (0:00–0:25)

1. Open the web URL → click **Get started** (or go to `/sign-up`).
2. Enter an email, password and the Clerk code if prompted → you land on `/onboarding`.

Say: "PaySplit splits every salary automatically into savings and payments, and records every
kobo twice in a ledger."

## 2. KYC and liveness (0:25–1:05)

1. On the onboarding checklist, click **Start verification** (or open `/onboarding/kyc`).
2. Click **Start Verification**.
3. Step 1: select **Nigeria Identity**, choose a state (for example Lagos), enter a city, click
   **Save and continue**.
4. Step 2: pick **BVN**, enter sandbox BVN `22222222222`, click **Continue to selfie**.
5. Step 3: take a selfie with the in-page camera (**Take selfie** → **Capture photo**) or upload
   an image, then click **Verify Identity**. Dojah runs liveness and selfie match;
   the result screen shows **Identity Verified**.

Say: "KYC is checked on the server. Dojah runs liveness first, then the ID and selfie match. We
never store the BVN or the selfie. The collection account is reserved right after verification."

6. Click **View setup checklist** to return to `/onboarding`.

## 3. Salary setup (1:05–1:55)

1. In the **Salary setup** card, click **Start salary setup**.
2. Income: employer `Acme Ltd`, monthly salary `600000`, payday `25` → **Save and continue**.
3. Wallet: wallet name `Rent`, type `Bills`, target `50000` → **Create wallet** (or **Skip**).
4. Recipient: bank `Access Bank`, account number `0123456789`, label `Mother` → **Save
   recipient**. The name is resolved with HePaid name enquiry before saving.
5. First rule: rule name `Rent`, destination the wallet, type `Fixed`, amount `50000` →
   **Save rule** → **Finish setup**.

Say: "This step collects the salary details, a wallet, a recipient and the first rule. The rule
stays a preview until saved."

## 4. Collection account, wallets and beneficiaries (1:55–2:20)

1. Open **Profile** from the avatar menu → show the **Collection account** card (masked account
   number, balance) and KYC status.
2. Click **Destination** in the top nav → **Wallets** tab → **Add wallet**; show the `Rent`
   wallet and its target progress.
3. Switch to **Beneficiary** → **Add beneficiary**; show the masked account number. Add a second
   beneficiary if you want the failed-transfer step.

Say: "The collection account is a HePaid virtual account. One user gets one account, and the
account number is masked in every list response."

## 5. Rule builder preview (2:20–2:50)

1. Click **Split Rules** in the top nav.
2. Show the rule list and the **Live preview** panel. Edit **Salary to preview (₦)** to `600000`
   or add a percentage rule (for example 10% to `Mother`).
3. Point at the per-line amounts, skipped lines and unallocated remainder.
4. Click **Save rules**. Order in the list is funding priority; **Run split** is on the same page.

Say: "Percentages are of gross salary, fixed amounts stay exact, and the remainder stays in the
collection account. Nothing is saved until Save rules."

## 6. Salary credit and automatic split (2:50–3:30)

1. Go back to **Dashboard**.
2. Click **Simulate salary (demo)**, enter `600000`, click **Simulate credit**.
3. Wait for the worker (a few seconds). The recent activity list shows the pay-in and the split
   run; the dashboard's Unallocated Balance and Total in Vaults update.

Say: "This button moves no provider funds. It calls the same pay-in handler and queue as a real
webhook. A real credit arrives from Monnify's Bank Simulator as a signed HePaid webhook. A split
runs only from a pay-in, with cycle key `payin:<id>`, so a replay cannot split the salary twice."

## 7. Transactions and receipt (3:30–4:00)

1. Click **Transactions** in the top nav.
2. Show the unified feed: the salary pay-in, savings allocations and beneficiary transfers.
3. Click the salary pay-in row → transaction detail. Show the **Timeline** and **Ledger entries**.
4. Click **Export receipt** or **Download PDF receipt**.

Say: "Every transaction links to its ledger lines. The receipt is deterministic and shows gross,
provider fee, net and the split summary."

## 8. Failed transfer and retry (4:00–4:35)

1. On **Transactions**, filter status **Failed**, or open a transfer whose provider status was
   `Failed`.
2. Open the failed payout detail page. Show that the principal and fee were returned to the
   collection balance.
3. Click **Retry failed item**. The payout is re-submitted with the same deterministic
   reference; the status refreshes.

Say: "A failed transfer reverses the principal and the fee. A timeout never reverses an unknown
outcome; the reconciler polls the provider. A retry reuses the same reference, so one transfer
can never pay twice."

## 9. Ledger adds up (4:35–5:00)

1. Open **Transactions** and download the CSV or PDF statement (date range buttons).
2. Show that sum of debits equals sum of credits in the ledger:
   - pay-in: debit `provider_balance` net + `provider_fee_expense` fee = credit collection gross;
   - transfer: debit collection + fee expense = credit `provider_balance`;
   - failed transfer: the reverse entry returns principal and fee;
   - savings move: debit collection = credit wallet.
3. Backend check if you have access:

```bash
pnpm --filter @paysplit/api test -- src/ledger
```

Or show the `GET /transactions/:id` ledger entries for the pay-in and the transfer.

Say: "The ledger is double-entry and append-only. Postgres triggers reject unbalanced entries
and forbid edits or deletes. The dashboard balance comes from the ledger, never from a column."
