const PLAIN_DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;

export function parseFiniteNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!PLAIN_DECIMAL_RE.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? (value === 0 ? 0 : value) : null;
}

export function parseStrictInteger(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(value) ? value : null;
}
