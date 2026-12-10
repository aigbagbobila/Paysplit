export interface StatementRow {
  date: Date;
  type: 'PAY_IN' | 'TRANSFER';
  direction: 'CREDIT' | 'DEBIT';
  reference: string;
  description: string;
  amountKobo: bigint;
  status: string;
}

const HEADER = [
  'date',
  'type',
  'direction',
  'reference',
  'description',
  'amount_kobo',
  'status',
] as const;

/** Spreadsheet formula injection guard for free-text cells. */
function cell(value: string): string {
  const guarded = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export function toCsv(rows: readonly StatementRow[]): string {
  const lines = rows.map((row) =>
    [
      row.date.toISOString(),
      row.type,
      row.direction,
      row.reference,
      row.description,
      row.amountKobo.toString(),
      row.status,
    ]
      .map(cell)
      .join(','),
  );
  return [HEADER.join(','), ...lines].join('\r\n') + '\r\n';
}
