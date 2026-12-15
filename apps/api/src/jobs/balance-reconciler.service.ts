import { Inject, Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { LedgerService } from '../ledger/ledger.service';
import { PROVIDER_BALANCE } from '../ledger/postings';
import { HEPAID_CLIENT } from '../providers/hepaid/hepaid.client';
import type { HepaidClient } from '../providers/hepaid/hepaid.client';

export interface BalanceReconcileResult {
  ledgerKobo: bigint;
  providerKobo: bigint;
  driftKobo: bigint;
  balanced: boolean;
}

/**
 * Compares the ledger's `provider_balance` asset with HePaid's available NGN
 * balance. A mismatch is logged and written to the audit log as a durable
 * alert; it is never auto-corrected (a human decides whether it is a timing
 * difference, an unrecorded fee or a real break).
 */
@Injectable()
export class BalanceReconcilerService {
  private readonly logger = new Logger(BalanceReconcilerService.name);

  constructor(
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    @Inject(HEPAID_CLIENT) private readonly hepaid: HepaidClient,
  ) {}

  async reconcile(now: Date = new Date()): Promise<BalanceReconcileResult> {
    const [balances, ledgerKobo] = await Promise.all([
      this.hepaid.getBalances(),
      this.ledger.getBalance(PROVIDER_BALANCE),
    ]);
    const ngn = balances.find((balance) => balance.currency === 'NGN');
    const providerKobo = BigInt(Math.trunc(ngn?.available ?? 0));
    const driftKobo = providerKobo - ledgerKobo;
    const balanced = driftKobo === 0n;

    if (!balanced) {
      this.logger.warn(
        `Provider balance drift: ledger ${ledgerKobo.toString()} vs provider ${providerKobo.toString()} kobo`,
      );
      try {
        await this.audit.record({
          userId: null,
          actorType: 'SYSTEM',
          action: 'PROVIDER_BALANCE_DRIFT',
          entityType: 'ledger_account',
          entityId: PROVIDER_BALANCE,
          after: {
            currency: 'NGN',
            ledgerKobo: ledgerKobo.toString(),
            providerKobo: providerKobo.toString(),
            driftKobo: driftKobo.toString(),
            observedAt: now.toISOString(),
          },
        });
      } catch {
        this.logger.warn('Failed to persist provider balance drift alert');
      }
    }

    return { ledgerKobo, providerKobo, driftKobo, balanced };
  }
}
