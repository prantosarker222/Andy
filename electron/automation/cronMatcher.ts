interface FieldBounds {
  min: number;
  max: number;
  isDow?: boolean;
}

const CRON_FIELDS: Array<{ name: string; bounds: FieldBounds }> = [
  { name: 'minute', bounds: { min: 0, max: 59 } },
  { name: 'hour', bounds: { min: 0, max: 23 } },
  { name: 'day of month', bounds: { min: 1, max: 31 } },
  { name: 'month', bounds: { min: 1, max: 12 } },
  { name: 'day of week', bounds: { min: 0, max: 6, isDow: true } },
];

function normalizeDow(val: number, isDow?: boolean): number {
  return isDow && val === 7 ? 0 : val;
}

function parsePart(part: string, bounds: FieldBounds): Set<number> | null {
  const trimmed = part.trim();
  if (!trimmed) return null;

  const stepPieces = trimmed.split('/');
  if (stepPieces.length > 2) return null;
  const rangeStr = stepPieces[0];
  let step = 1;
  if (stepPieces.length === 2) {
    if (!/^\d+$/.test(stepPieces[1])) return null;
    step = Number.parseInt(stepPieces[1], 10);
    if (step <= 0) return null;
  }

  let start = bounds.min;
  let end = bounds.max;
  if (rangeStr === '*') {
    // Full range
  } else if (rangeStr.includes('-')) {
    const [aStr, bStr] = rangeStr.split('-');
    if (!/^\d+$/.test(aStr) || !/^\d+$/.test(bStr)) return null;
    start = normalizeDow(Number.parseInt(aStr, 10), bounds.isDow);
    end = normalizeDow(Number.parseInt(bStr, 10), bounds.isDow);
    if (start < bounds.min || start > bounds.max || end < bounds.min || end > bounds.max || start > end) {
      return null;
    }
  } else {
    if (!/^\d+$/.test(rangeStr)) return null;
    const single = normalizeDow(Number.parseInt(rangeStr, 10), bounds.isDow);
    if (single < bounds.min || single > bounds.max) return null;
    if (stepPieces.length === 2) {
      start = single;
      end = bounds.max;
    } else {
      return new Set([single]);
    }
  }

  const out = new Set<number>();
  for (let v = start; v <= end; v += step) {
    out.add(v);
  }
  return out.size > 0 ? out : null;
}

function parseField(field: string, bounds: FieldBounds): Set<number> | null {
  const parts = field.split(',');
  const merged = new Set<number>();
  for (const part of parts) {
    const parsed = parsePart(part, bounds);
    if (!parsed) return null;
    for (const v of parsed) merged.add(v);
  }
  return merged.size > 0 ? merged : null;
}

export function validateCronExpression(expr: string): { ok: boolean; error?: string } {
  const clean = (expr || '').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length !== 5) {
    return { ok: false, error: 'Cron expression must have exactly 5 fields: min hour dom month dow.' };
  }
  for (let i = 0; i < 5; i++) {
    const parsed = parseField(parts[i], CRON_FIELDS[i].bounds);
    if (!parsed) {
      return { ok: false, error: `Invalid cron ${CRON_FIELDS[i].name} field: "${parts[i]}"` };
    }
  }
  return { ok: true };
}

export function matchesCronAt(expr: string, date: Date): boolean {
  const clean = (expr || '').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length !== 5) return false;

  const mins = parseField(parts[0], CRON_FIELDS[0].bounds);
  const hours = parseField(parts[1], CRON_FIELDS[1].bounds);
  const doms = parseField(parts[2], CRON_FIELDS[2].bounds);
  const months = parseField(parts[3], CRON_FIELDS[3].bounds);
  const dows = parseField(parts[4], CRON_FIELDS[4].bounds);
  if (!mins || !hours || !doms || !months || !dows) return false;

  return (
    mins.has(date.getMinutes()) &&
    hours.has(date.getHours()) &&
    doms.has(date.getDate()) &&
    months.has(date.getMonth() + 1) &&
    dows.has(date.getDay())
  );
}
