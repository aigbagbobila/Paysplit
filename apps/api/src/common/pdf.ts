/**
 * Tiny dependency-free PDF 1.4 writer for receipts and statements.
 * Text-only, Helvetica, A4-ish points, ASCII-safe. Avoids native modules so
 * the API stays cheap to install on free hosting.
 */

function ascii(value: string): string {
  return value
    .replace(/₦/g, 'NGN ')
    .replace(/•/g, '*')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '?');
}

function escapePdf(value: string): string {
  return ascii(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapLine(line: string, maxChars = 92): string[] {
  const clean = ascii(line);
  if (clean.length <= maxChars) return [clean];
  const parts: string[] = [];
  let remaining = clean;
  while (remaining.length > maxChars) {
    let cut = remaining.lastIndexOf(' ', maxChars);
    if (cut <= 0) cut = maxChars;
    parts.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut).trimStart();
  }
  if (remaining.length > 0) parts.push(remaining);
  return parts;
}

export interface PdfOptions {
  title: string;
  lines: string[];
  footer?: string;
}

export function renderPdf(options: PdfOptions): Buffer {
  const wrapped = options.lines.flatMap((line) => wrapLine(line));
  const linesPerPage = 46;
  const pages: string[][] = [];
  for (let i = 0; i < wrapped.length; i += linesPerPage) {
    pages.push(wrapped.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) pages.push([]);

  const fontId = 3;
  const pageIds = pages.map((_, index) => 4 + index * 2);
  const objects = new Map<number, string>();

  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>');
  objects.set(
    2,
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
  );
  objects.set(fontId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  pages.forEach((pageLines, index) => {
    const pageId = 4 + index * 2;
    const contentId = pageId + 1;
    const textLines = [
      options.title,
      ...pageLines,
      ...(options.footer ? ['', options.footer] : []),
      `Page ${index + 1} / ${pages.length}`,
    ];
    let y = 800;
    const commands: string[] = [];
    textLines.forEach((line, lineIndex) => {
      const size = lineIndex === 0 ? 15 : 10;
      const text = escapePdf(line);
      commands.push(
        `BT /F1 ${size} Tf 48 ${y} Td ${lineIndex === 0 ? '0.35 0.30 0.85 rg ' : '0.1 0.1 0.1 rg '}(${text}) Tj ET`,
      );
      y -= lineIndex === 0 ? 24 : 15;
    });
    const stream = commands.join('\n');
    objects.set(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    objects.set(
      contentId,
      `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    );
  });

  const maxObject = Math.max(...objects.keys());
  let output = '%PDF-1.4\n';
  const offsets = new Array<number>(maxObject + 1).fill(0);
  for (let id = 1; id <= maxObject; id += 1) {
    const body = objects.get(id);
    if (!body) continue;
    offsets[id] = Buffer.byteLength(output, 'latin1');
    output += `${id} 0 obj\n${body}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(output, 'latin1');
  output += `xref\n0 ${maxObject + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= maxObject; id += 1) {
    output += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  output += `trailer\n<< /Size ${maxObject + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(output, 'latin1');
}
