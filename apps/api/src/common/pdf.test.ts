import { describe, expect, it } from 'vitest';
import { renderPdf } from './pdf';

describe('renderPdf', () => {
  it('writes a valid PDF with title, lines and an xref table', () => {
    const pdf = renderPdf({
      title: 'PaySplit Test',
      lines: ['Gross: NGN 600,000.00', 'Masked: ****5678', 'Characters (parens) \\ escaped'],
      footer: 'Test mode',
    });
    const text = pdf.toString('latin1');
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('/Type /Catalog');
    expect(text).toContain('PaySplit Test');
    expect(text).toContain('Gross: NGN 600,000.00');
    expect(text).toContain('Characters \\(parens\\) \\\\ escaped');
    expect(text).toContain('xref');
    expect(text).toContain('startxref');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('paginates long statements and replaces non-ASCII characters', () => {
    const lines = Array.from({ length: 120 }, (_, i) => `Line ${i} ₦ • test`);
    const text = renderPdf({ title: 'Long', lines }).toString('latin1');
    expect(text).toContain('/Count 3');
    expect(text).toContain('Page 1 / 3');
    expect(text).toContain('NGN ');
    expect(text).not.toContain('₦');
  });
});
