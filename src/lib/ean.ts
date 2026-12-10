/**
 * A 13-digit EAN from what a catalogue cell or a search box holds, spaces and hyphens left out; a 12-digit UPC gets
 * back the leading zero a spreadsheet drops from numbers. Null for anything else.
 */
export function normalizeEan(text: string): string | null {
  const digits = text.replace(/[\s-]/g, '');
  if (/^\d{13}$/.test(digits)) return digits;
  if (/^\d{12}$/.test(digits)) return `0${digits}`;
  return null;
}
