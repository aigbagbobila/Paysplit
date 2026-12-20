import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Transfer } from '@prisma/client';
import {
  assertTransition,
  formatKobo,
  SPLIT_RUN_TRANSITIONS,
  TRANSFER_TRANSITIONS,
} from '@paysplit/shared';
import { randomUUID } from 'node:crypto';
import { renderPdf } from '../common/pdf';
import { ENV } from '../config/env.module';
import type { Env } from '../config/env';
import { LedgerService } from '../ledger/ledger.service';
import {
  collectionAccountCode,
  feeAdjustmentJournal,
  transferFailedJournal,
  transferInitiatedJournal,
  transferReversedJournal,
} from '../ledger/postings';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { HEPAID_CLIENT, HepaidError } from '../providers/hepaid/hepaid.client';
import type { HepaidClient, HepaidTransfer } from '../providers/hepaid/hepaid.client';
import { mapProviderStatus, mapTransferEvent } from './transfer.mapper';
import type { MappedTransferStatus } from './transfer.mapper';

export interface TransferView {
  id: string;
  providerReference: string;
  status: Transfer['status'];
  amountKobo: string;
  feeKobo: string;
  attempts: number;
  failureReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TransferDetailView extends TransferView {
  splitRunId: string | null;
  beneficiary: {
    id: string;
    label: string;
    bankName: string;
    maskedAccountNumber: string;
    resolvedAccountName: string;
  } | null;
}

export interface InitiateTransferInput {
  userId: string;
  splitRunId: string;
  itemId: string;
  ruleId: string;
  amountKobo: bigint;
  beneficiary: { bankCode: string; accountNumber: string; accountName: string };
}

interface ProviderResult {
  status: MappedTransferStatus;
  providerTransferId: string | null;
  rawStatus: string;
  failureReason: string | null;
  /** Actual provider fee in kobo when the provider reported it. */
  feeKobo: bigint | null;
}

@Injectable()
export class TransfersService {
  private readonly logger = new Logger(TransfersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    @Inject(HEPAID_CLIENT) private readonly hepaid: HepaidClient,
    @Inject(ENV) private readonly env: Env,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Reserves the transfer and posts the initiation journal first, then calls
   * HePaid. The provider reference and idempotency key are stable, so a retried
   * call cannot pay twice.
   */
  async initiate(input: InitiateTransferInput): Promise<void> {
    const existing = await this.prisma.transfer.findUnique({
      where: { splitRunItemId: input.itemId },
    });
    if (existing) return;

    if (input.amountKobo <= 0n || input.amountKobo > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error('Transfer amount is out of range');
    }

    const transferId = randomUUID();
    const providerReference = `ps_tr_${transferId}`;
    const feeKobo = this.env.HEPAID_FEE_ESTIMATE_KOBO;
    const occurredAt = new Date();

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.transfer.create({
          data: {
            id: transferId,
            userId: input.userId,
            splitRunItemId: input.itemId,
            providerReference,
            idempotencyKey: `transfer_${input.itemId}`,
            amountKobo: input.amountKobo,
            feeKobo,
            currency: 'NGN',
            status: 'PENDING',
            attempts: 1,
          },
        });

        await this.ledger.postJournal(
          tx,
          transferInitiatedJournal({
            reference: `transfer:init:${transferId}`,
            splitRunId: input.splitRunId,
            ruleId: input.ruleId,
            occurredAt,
            amountKobo: input.amountKobo,
            providerFeeKobo: feeKobo,
            collectionAccountCode: collectionAccountCode(input.userId),
            currency: 'NGN',
          }),
        );

        await tx.splitRunItem.update({
          where: { id: input.itemId },
          data: { status: 'PROCESSING' },
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return;
      }
      throw error;
    }

    try {
      const provider = await this.hepaid.createTransfer(
        {
          reference: providerReference,
          amount: Number(input.amountKobo),
          currency: 'NGN',
          recipient: {
            bankCode: input.beneficiary.bankCode,
            accountNumber: input.beneficiary.accountNumber,
            accountName: input.beneficiary.accountName,
          },
          narration: 'PaySplit salary split',
          metadata: { userId: input.userId, splitRunId: input.splitRunId },
        },
        `transfer_${input.itemId}`,
      );

      if (provider.fee !== Number(feeKobo)) {
        this.logger.warn('Provider transfer fee differs from the estimate; reconciling');
      }

      await this.applyResult(transferId, this.fromProvider(provider));
    } catch (error) {
      await this.handleInitiationError(transferId, providerReference, error);
    }
  }

  async handleWebhook(type: string, data: unknown): Promise<void> {
    const event = mapTransferEvent(type, data);
    const transfer = await this.prisma.transfer.findUnique({
      where: { providerReference: event.reference },
      select: { id: true },
    });
    if (!transfer) {
      this.logger.warn('Transfer webhook for an unknown reference');
      return;
    }

    await this.applyResult(transfer.id, {
      status: event.status,
      providerTransferId: event.providerTransferId,
      rawStatus: event.rawStatus,
      failureReason: event.failureReason,
      feeKobo: event.feeKobo !== null ? BigInt(event.feeKobo) : null,
    });
  }

  /** Used by the transfer reconciler after polling `GET /transfers/{ref}`. */
  async applyProviderResult(transferId: string, provider: HepaidTransfer): Promise<void> {
    await this.applyResult(transferId, this.fromProvider(provider));
  }

  /**
   * Records a failed reconciliation poll. Uses exponential backoff and, once
   * `maxAttempts` is exhausted, fails the transfer terminally and posts the
   * failure reversal so the user's money returns.
   */
  async recordReconcileFailure(
    transferId: string,
    now: Date,
    maxAttempts = 5,
  ): Promise<'retry' | 'failed' | 'ignored'> {
    const current = await this.prisma.transfer.findUnique({ where: { id: transferId } });
    if (!current) return 'ignored';
    if (current.status !== 'PENDING' && current.status !== 'PROCESSING') return 'ignored';

    const attempts = current.attempts + 1;
    if (attempts >= maxAttempts) {
      await this.prisma.transfer.update({
        where: { id: transferId },
        data: { attempts },
      });
      await this.applyResult(transferId, {
        status: 'FAILED',
        providerTransferId: current.providerTransferId,
        rawStatus: 'Unreconciled',
        failureReason: 'manual_review',
        feeKobo: null,
      });
      return 'failed';
    }

    const delayMs = Math.min(60_000 * 2 ** (attempts - 1), 16 * 60_000);
    await this.prisma.transfer.update({
      where: { id: transferId },
      data: {
        attempts,
        nextRetryAt: new Date(now.getTime() + delayMs),
        rawStatus: 'reconcile_pending',
      },
    });
    return 'retry';
  }

  async getForUser(userId: string, transferId: string): Promise<TransferDetailView> {
    const row = await this.prisma.transfer.findFirst({
      where: { id: transferId, userId },
      include: {
        splitRunItem: {
          select: {
            splitRunId: true,
            beneficiary: {
              select: {
                id: true,
                label: true,
                bankName: true,
                accountNumber: true,
                resolvedAccountName: true,
              },
            },
          },
        },
      },
    });
    if (!row) throw new NotFoundException('Transfer not found');

    return {
      ...this.toView(row),
      splitRunId: row.splitRunItem.splitRunId,
      beneficiary: row.splitRunItem.beneficiary
        ? {
            id: row.splitRunItem.beneficiary.id,
            label: row.splitRunItem.beneficiary.label,
            bankName: row.splitRunItem.beneficiary.bankName,
            maskedAccountNumber: `••••••${row.splitRunItem.beneficiary.accountNumber.slice(-4)}`,
            resolvedAccountName: row.splitRunItem.beneficiary.resolvedAccountName,
          }
        : null,
    };
  }

  async getReceiptPdf(userId: string, transferId: string): Promise<Buffer> {
    const transfer = await this.getForUser(userId, transferId);
    return renderPdf({
      title: 'PaySplit Payout Receipt',
      lines: [
        `Transfer ID: ${transfer.id}`,
        `Provider reference: ${transfer.providerReference}`,
        `Status: ${transfer.status}`,
        `Created: ${transfer.createdAt.toISOString()}`,
        `Updated: ${transfer.updatedAt.toISOString()}`,
        '',
        `Amount: ${formatKobo(BigInt(transfer.amountKobo))}`,
        `Fee: ${formatKobo(BigInt(transfer.feeKobo))}`,
        transfer.failureReason
          ? `Failure reason: ${transfer.failureReason}`
          : 'Failure reason: none',
        '',
        transfer.beneficiary
          ? `Recipient: ${transfer.beneficiary.label} - ${transfer.beneficiary.resolvedAccountName}`
          : 'Recipient: unknown',
        transfer.beneficiary
          ? `${transfer.beneficiary.bankName} ${transfer.beneficiary.maskedAccountNumber}`
          : '',
        transfer.splitRunId ? `Split run: ${transfer.splitRunId}` : '',
      ].filter(Boolean),
      footer: 'Test mode document. No real money is moved by PaySplit test keys.',
    });
  }

  async refreshForUser(userId: string, transferId: string): Promise<TransferView> {
    const transfer = await this.prisma.transfer.findFirst({
      where: { id: transferId, userId },
    });
    if (!transfer) throw new NotFoundException('Transfer not found');

    try {
      const provider = await this.hepaid.getTransfer(transfer.providerReference);
      await this.applyResult(transfer.id, this.fromProvider(provider));
    } catch (error) {
      if (!(error instanceof HepaidError)) throw error;
      this.logger.warn('Transfer refresh failed; keeping the current status');
    }

    const updated = await this.prisma.transfer.findUniqueOrThrow({ where: { id: transfer.id } });
    return this.toView(updated);
  }

  /** Recomputes the parent run from its items; safe to call repeatedly. */
  async refreshRunStatus(splitRunId: string): Promise<string | null> {
    const run = await this.prisma.splitRun.findUnique({
      where: { id: splitRunId },
      include: { items: { select: { status: true, amountKobo: true, skipReason: true } } },
    });
    if (!run) return null;

    const items = run.items;
    const inFlight = items.some(
      (item) => item.status === 'PENDING' || item.status === 'PROCESSING',
    );
    const failures = items.some((item) => item.status === 'FAILED' || item.status === 'REVERSED');
    const successes = items.some((item) => item.status === 'SUCCEEDED');
    const unfunded = items.some(
      (item) => item.status === 'SKIPPED' && item.skipReason === 'INSUFFICIENT_FUNDS',
    );

    let next: 'PROCESSING' | 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'FAILED';
    if (inFlight) next = 'PROCESSING';
    else if ((failures && successes) || unfunded) next = 'PARTIALLY_COMPLETED';
    else if (failures) next = 'FAILED';
    else next = 'COMPLETED';

    if (run.status === next) {
      return next;
    }

    try {
      assertTransition('split run', SPLIT_RUN_TRANSITIONS, run.status, next);
    } catch {
      // A late reversal after a run is already terminal is reflected on the
      // item/transfer; do not log a spurious transition warning.
      return run.status;
    }

    const allocated = items
      .filter((item) => item.status !== 'SKIPPED')
      .reduce((total, item) => total + item.amountKobo, 0n);
    const terminal = next !== 'PROCESSING';

    await this.prisma.splitRun.update({
      where: { id: run.id },
      data: {
        status: next,
        allocatedKobo: allocated,
        remainderKobo: run.grossKobo - allocated,
        ...(terminal ? { finishedAt: new Date() } : {}),
      },
    });

    if (terminal && run.status !== next) {
      const amount = formatKobo(run.grossKobo);
      const message =
        next === 'COMPLETED'
          ? {
              type: 'SPLIT_COMPLETED' as const,
              title: 'Salary split complete',
              body: `${amount} was split according to your rules.`,
            }
          : next === 'PARTIALLY_COMPLETED'
            ? failures
              ? {
                  type: 'SPLIT_PARTIALLY_COMPLETED' as const,
                  title: 'Some payments failed',
                  body: `We split ${amount}, but one or more payouts failed. Failed amounts are back in your collection account.`,
                }
              : {
                  type: 'SPLIT_PARTIALLY_COMPLETED' as const,
                  title: 'Some rules were skipped',
                  body: `${formatKobo(allocated)} was split. The balance could not cover every rule, so ${formatKobo(run.grossKobo - allocated)} stayed in your collection account.`,
                }
            : {
                type: 'SPLIT_FAILED' as const,
                title: 'Split could not complete',
                body: `We could not pay out ${amount}. The money remains in your collection account.`,
              };

      await this.notifications.notify({
        userId: run.userId,
        type: message.type,
        title: message.title,
        body: message.body,
        metadata: { splitRunId: run.id },
      });
    }

    return next;
  }

  private fromProvider(provider: HepaidTransfer): ProviderResult {
    return {
      status: mapProviderStatus(provider.status),
      providerTransferId: provider.id,
      rawStatus: provider.status,
      failureReason: provider.failureReason,
      feeKobo:
        typeof provider.fee === 'number' && Number.isFinite(provider.fee)
          ? BigInt(Math.trunc(provider.fee))
          : null,
    };
  }

  private async applyResult(transferId: string, result: ProviderResult): Promise<void> {
    const current = await this.prisma.transfer.findUnique({
      where: { id: transferId },
      include: { splitRunItem: { select: { splitRunId: true, sourceRuleId: true } } },
    });
    if (!current) return;

    if (current.status === result.status) {
      await this.refreshRunStatus(current.splitRunItem.splitRunId);
      return;
    }

    try {
      assertTransition('transfer', TRANSFER_TRANSITIONS, current.status, result.status);
    } catch {
      // An out-of-order or duplicate webhook must not corrupt the record.
      this.logger.warn('Ignoring an illegal transfer transition');
      return;
    }

    const occurredAt = new Date();
    const effectiveFee = result.feeKobo ?? current.feeKobo;
    const feeDiff = effectiveFee - current.feeKobo;
    let applied = false;
    try {
      await this.prisma.$transaction(async (tx) => {
        // Conditional claim: if another worker/webhook already moved this
        // transfer, do nothing (prevents duplicate journals/notifications).
        const updated = await tx.transfer.updateMany({
          where: { id: current.id, status: current.status },
          data: {
            status: result.status,
            providerTransferId: result.providerTransferId,
            rawStatus: result.rawStatus,
            failureReason: result.failureReason,
            feeKobo: effectiveFee,
            nextRetryAt:
              result.status === 'PROCESSING' ? new Date(occurredAt.getTime() + 60_000) : null,
          },
        });
        if (updated.count === 0) return;
        applied = true;

        if (feeDiff !== 0n) {
          // Append-only correcting entry for actual vs estimated provider fee.
          await this.ledger.postJournal(
            tx,
            feeAdjustmentJournal({
              reference: `transfer:fee_adjust:${current.id}`,
              occurredAt,
              providerFeeDeltaKobo: feeDiff,
              transferId: current.id,
              currency: 'NGN',
            }),
          );
        }

        if (result.status === 'FAILED') {
          await this.ledger.postJournal(
            tx,
            transferFailedJournal({
              reference: `transfer:failed:${current.id}`,
              splitRunId: current.splitRunItem.splitRunId,
              ruleId: current.splitRunItem.sourceRuleId,
              occurredAt,
              amountKobo: current.amountKobo,
              providerFeeKobo: effectiveFee,
              collectionAccountCode: collectionAccountCode(current.userId),
              currency: 'NGN',
            }),
          );
          await tx.splitRunItem.update({
            where: { id: current.splitRunItemId },
            data: { status: 'FAILED' },
          });
        } else if (result.status === 'REVERSED') {
          if (current.status !== 'REVERSED') {
            await this.ledger.postJournal(
              tx,
              transferReversedJournal({
                reference: `transfer:reversed:${current.id}`,
                splitRunId: current.splitRunItem.splitRunId,
                ruleId: current.splitRunItem.sourceRuleId,
                occurredAt,
                amountKobo: current.amountKobo,
                providerFeeKobo: current.feeKobo,
                collectionAccountCode: collectionAccountCode(current.userId),
                currency: 'NGN',
              }),
            );
          }
          await tx.splitRunItem.update({
            where: { id: current.splitRunItemId },
            data: { status: 'REVERSED' },
          });
        } else if (result.status === 'SUCCEEDED') {
          await tx.splitRunItem.update({
            where: { id: current.splitRunItemId },
            data: { status: 'SUCCEEDED' },
          });
        }
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        // Journal already posted by an earlier delivery.
      } else {
        throw error;
      }
    }

    if (!applied) return;

    await this.refreshRunStatus(current.splitRunItem.splitRunId);

    if (result.status === 'FAILED') {
      await this.notifications.notify({
        userId: current.userId,
        type: 'TRANSFER_FAILED',
        title: 'Payout failed',
        body: `A ${formatKobo(current.amountKobo)} payout could not be completed. The money is back in your collection account.`,
        metadata: { transferId: current.id },
      });
    }
  }

  private async handleInitiationError(
    transferId: string,
    providerReference: string,
    error: unknown,
  ): Promise<void> {
    if (error instanceof HepaidError) {
      if (error.code === 'duplicate_reference' || error.httpStatus === 409) {
        try {
          const provider = await this.hepaid.getTransfer(providerReference);
          await this.applyResult(transferId, this.fromProvider(provider));
          return;
        } catch {
          // Fall through to the retry path.
        }
      }

      if (
        error.httpStatus >= 400 &&
        error.httpStatus < 500 &&
        error.httpStatus !== 409 &&
        error.httpStatus !== 429
      ) {
        await this.applyResult(transferId, {
          status: 'FAILED',
          providerTransferId: null,
          rawStatus: 'Rejected',
          failureReason: error.code,
          feeKobo: null,
        });
        return;
      }
    }

    // Unknown outcome: keep PROCESSING and let the poller reconcile. The money
    // is not reversed on a timeout, because the transfer may still succeed.
    await this.prisma.transfer.update({
      where: { id: transferId },
      data: {
        status: 'PROCESSING',
        rawStatus: 'provider_unavailable',
        nextRetryAt: new Date(Date.now() + 60_000),
      },
    });
    this.logger.warn('Transfer outcome unknown; left PROCESSING for reconciliation');
  }

  private toView(transfer: Transfer): TransferView {
    return {
      id: transfer.id,
      providerReference: transfer.providerReference,
      status: transfer.status,
      amountKobo: transfer.amountKobo.toString(),
      feeKobo: transfer.feeKobo.toString(),
      attempts: transfer.attempts,
      failureReason: transfer.failureReason,
      createdAt: transfer.createdAt,
      updatedAt: transfer.updatedAt,
    };
  }
}
