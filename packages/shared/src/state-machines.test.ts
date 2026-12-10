import { describe, expect, it } from 'vitest';
import {
  assertTransition,
  canTransition,
  IllegalTransitionError,
  KYC_TRANSITIONS,
  SPLIT_RUN_ITEM_TRANSITIONS,
  SPLIT_RUN_TRANSITIONS,
  TRANSFER_TRANSITIONS,
} from './state-machines';

describe('transfer state machine', () => {
  it('allows the documented path', () => {
    expect(canTransition(TRANSFER_TRANSITIONS, 'PENDING', 'PROCESSING')).toBe(true);
    expect(canTransition(TRANSFER_TRANSITIONS, 'PROCESSING', 'SUCCEEDED')).toBe(true);
    expect(canTransition(TRANSFER_TRANSITIONS, 'SUCCEEDED', 'REVERSED')).toBe(true);
  });

  it('blocks resurrection of a failed transfer', () => {
    expect(canTransition(TRANSFER_TRANSITIONS, 'FAILED', 'SUCCEEDED')).toBe(false);
    expect(canTransition(TRANSFER_TRANSITIONS, 'FAILED', 'PROCESSING')).toBe(false);
    expect(canTransition(TRANSFER_TRANSITIONS, 'REVERSED', 'SUCCEEDED')).toBe(false);
  });

  it('treats the same state as a no-op', () => {
    expect(canTransition(TRANSFER_TRANSITIONS, 'PROCESSING', 'PROCESSING')).toBe(true);
  });

  it('throws on illegal transitions', () => {
    expect(() => assertTransition('transfer', TRANSFER_TRANSITIONS, 'FAILED', 'SUCCEEDED')).toThrow(
      IllegalTransitionError,
    );
  });
});

describe('split run and item machines', () => {
  it('lets a partially completed run retry items', () => {
    expect(canTransition(SPLIT_RUN_TRANSITIONS, 'PARTIALLY_COMPLETED', 'PROCESSING')).toBe(true);
    expect(canTransition(SPLIT_RUN_TRANSITIONS, 'COMPLETED', 'PROCESSING')).toBe(false);
  });

  it('lets a failed item be retried but not a skipped one', () => {
    expect(canTransition(SPLIT_RUN_ITEM_TRANSITIONS, 'FAILED', 'PROCESSING')).toBe(true);
    expect(canTransition(SPLIT_RUN_ITEM_TRANSITIONS, 'SKIPPED', 'PROCESSING')).toBe(false);
    expect(canTransition(SPLIT_RUN_ITEM_TRANSITIONS, 'SUCCEEDED', 'REVERSED')).toBe(true);
  });
});

describe('KYC state machine', () => {
  it('only reaches VERIFIED from PENDING', () => {
    expect(canTransition(KYC_TRANSITIONS, 'NOT_STARTED', 'VERIFIED')).toBe(false);
    expect(canTransition(KYC_TRANSITIONS, 'PENDING', 'VERIFIED')).toBe(true);
    expect(canTransition(KYC_TRANSITIONS, 'FAILED', 'PENDING')).toBe(true);
  });
});
