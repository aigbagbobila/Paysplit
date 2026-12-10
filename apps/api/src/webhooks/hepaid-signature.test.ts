import { describe, expect, it } from 'vitest';
import { signHepaidPayload, verifyHepaidSignature } from './hepaid-signature';

const secret = 'whsec_test_secret';
const body = Buffer.from(JSON.stringify({ id: 'evt_1', type: 'ping' }));
const now = 1_766_000_000;

describe('verifyHepaidSignature', () => {
  it('accepts a correctly signed delivery', () => {
    const header = signHepaidPayload(body, secret, now);
    expect(verifyHepaidSignature(body, header, secret, { nowSeconds: now })).toBe(true);
  });

  it('rejects a tampered body', () => {
    const header = signHepaidPayload(body, secret, now);
    const tampered = Buffer.from(JSON.stringify({ id: 'evt_2', type: 'ping' }));
    expect(verifyHepaidSignature(tampered, header, secret, { nowSeconds: now })).toBe(false);
  });

  it('rejects the wrong secret', () => {
    const header = signHepaidPayload(body, secret, now);
    expect(verifyHepaidSignature(body, header, 'whsec_other', { nowSeconds: now })).toBe(false);
  });

  it('rejects stale deliveries outside the tolerance', () => {
    const header = signHepaidPayload(body, secret, now - 301);
    expect(verifyHepaidSignature(body, header, secret, { nowSeconds: now })).toBe(false);
  });

  it('rejects malformed headers', () => {
    expect(verifyHepaidSignature(body, undefined, secret, { nowSeconds: now })).toBe(false);
    expect(verifyHepaidSignature(body, 't=abc,v1=deadbeef', secret, { nowSeconds: now })).toBe(
      false,
    );
    expect(verifyHepaidSignature(body, 'v1=deadbeef', secret, { nowSeconds: now })).toBe(false);
    expect(verifyHepaidSignature(body, `t=${now},v1=zzzz`, secret, { nowSeconds: now })).toBe(
      false,
    );
  });

  it('cannot be fooled by a different body length signature', () => {
    const header = `t=${now},v1=abcd`;
    expect(verifyHepaidSignature(body, header, secret, { nowSeconds: now })).toBe(false);
  });
});
