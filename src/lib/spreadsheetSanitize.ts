/**
 * Protects exported Excel and CSV cells against spreadsheet formula injection
 * while keeping numeric values, booleans, empty cells, and valid numeric strings intact.
 */
export function sanitizeSpreadsheetCell<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;

  const str = String(value);
  if (!str || str === '-' || str === '—') return value;

  // Preserve valid negative/positive numeric strings cleanly
  if (/^-?\d+(\.\d+)?$/.test(str.trim())) return value;

  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}` as unknown as T;
  }
  return value;
}
