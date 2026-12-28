export const EXPORT_TYPES = [
  'employees',
  'leave',
  'attendance',
  'payroll',
  'payslips',
] as const;

export type ExportType = (typeof EXPORT_TYPES)[number];

export function csvCell(value: unknown): string {
  const text = value == null ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return (
    [headers.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))].join(
      '\n',
    ) + '\n'
  );
}

export function isExportType(value: string): value is ExportType {
  return (EXPORT_TYPES as readonly string[]).includes(value);
}
