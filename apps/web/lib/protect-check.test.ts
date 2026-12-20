import { describe, expect, it } from 'vitest';
import { isProtectCheckPath } from './protect-check';

describe('isProtectCheckPath', () => {
  it('matches the protect-check routes', () => {
    expect(isProtectCheckPath('/sign-up/protect-check')).toBe(true);
    expect(isProtectCheckPath('/sign-in/protect-check/')).toBe(true);
  });

  it('ignores other auth routes and missing pathnames', () => {
    expect(isProtectCheckPath('/sign-up')).toBe(false);
    expect(isProtectCheckPath('/sign-up/verify-email-address')).toBe(false);
    expect(isProtectCheckPath('/dashboard')).toBe(false);
    expect(isProtectCheckPath(null)).toBe(false);
  });
});
