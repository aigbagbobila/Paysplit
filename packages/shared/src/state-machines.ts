/**
 * State machines live in the shared package so the API, workers and tests
 * cannot drift apart. A repeated transition to the same state is a no-op and
 * is allowed; anything else must be listed explicitly.
 */

export class IllegalTransitionError extends Error {
  constructor(
    readonly machine: string,
    readonly from: string,
    readonly to: string,
  ) {
    super(`Illegal ${machine} transition: ${from} -> ${to}`);
    this.name = 'IllegalTransitionError';
  }
}

export type TransitionMap<S extends string> = { readonly [K in S]: readonly S[] };

export function canTransition<S extends string>(
  map: TransitionMap<S>,
  from: S,
  to: S,
): boolean {
  if (from === to) return true;
  return map[from].includes(to);
}

export function assertTransition<S extends string>(
  machine: string,
  map: TransitionMap<S>,
  from: S,
  to: S,
): void {
  if (!canTransition(map, from, to)) {
    throw new IllegalTransitionError(machine, from, to);
  }
}

export type TransferStatus = 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'REVERSED';

export const TRANSFER_TRANSITIONS: TransitionMap<TransferStatus> = {
  PENDING: ['PROCESSING', 'SUCCEEDED', 'FAILED', 'REVERSED'],
  PROCESSING: ['SUCCEEDED', 'FAILED', 'REVERSED'],
  SUCCEEDED: ['REVERSED'],
  FAILED: [],
  REVERSED: [],
};

export type SplitRunStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'FAILED';

export const SPLIT_RUN_TRANSITIONS: TransitionMap<SplitRunStatus> = {
  PENDING: ['PROCESSING', 'FAILED'],
  PROCESSING: ['COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED'],
  PARTIALLY_COMPLETED: ['PROCESSING', 'COMPLETED'],
  COMPLETED: [],
  FAILED: ['PROCESSING'],
};

export type SplitRunItemStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'SKIPPED'
  | 'REVERSED';

export const SPLIT_RUN_ITEM_TRANSITIONS: TransitionMap<SplitRunItemStatus> = {
  PENDING: ['PROCESSING', 'SKIPPED', 'FAILED'],
  PROCESSING: ['SUCCEEDED', 'FAILED', 'REVERSED'],
  FAILED: ['PROCESSING'],
  SUCCEEDED: ['REVERSED'],
  SKIPPED: [],
  REVERSED: [],
};

export type KycStatus = 'NOT_STARTED' | 'PENDING' | 'VERIFIED' | 'FAILED';

export const KYC_TRANSITIONS: TransitionMap<KycStatus> = {
  NOT_STARTED: ['PENDING'],
  PENDING: ['VERIFIED', 'FAILED'],
  VERIFIED: [],
  FAILED: ['PENDING'],
};
