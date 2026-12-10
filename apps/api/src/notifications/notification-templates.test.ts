import { describe, expect, it } from 'vitest';
import { renderNotificationEmail } from './notification-templates';

describe('renderNotificationEmail', () => {
  it('renders the title and body in both formats', () => {
    const email = renderNotificationEmail('Salary received', '₦600,000.00 arrived.');
    expect(email.subject).toBe('Salary received');
    expect(email.text).toContain('₦600,000.00 arrived.');
    expect(email.html).toContain('Salary received');
  });

  it('escapes markup from sender names', () => {
    const email = renderNotificationEmail(
      'Salary received',
      '<img src=x onerror="alert(1)"> & co',
    );
    expect(email.html).not.toContain('<img');
    expect(email.html).toContain('&lt;img');
    expect(email.html).toContain('&amp; co');
  });
});
