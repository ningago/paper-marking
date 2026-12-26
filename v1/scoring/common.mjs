// The scoring boundary accepts plain JSON. Invalid academic inputs become review
// reasons for one unit. Ambiguous sheet identities invalidate the whole sheet.
export class ScoringError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
export function check(ok, code, message) {
  if (!ok) throw new ScoringError(code, message);
}
export const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
export const text = x => typeof x === 'string' && x.trim().length > 0;
export const list = x => Array.isArray(x) && x.length > 0;
export const validScore = x => Number.isFinite(x) && x >= 0 && x <= 300 && Number.isInteger(x * 2);
export const validMax = x => validScore(x) && x > 0;

export function byId(rows, label) {
  check(list(rows), 'MISSING', `缺少${label}`);
  const map = new Map();
  for (const row of rows) {
    check(object(row) && text(row.id) && row.id === row.id.trim() && !map.has(row.id),
      'DUPLICATE_ID', `${label}编号无效或重复`);
    map.set(row.id, row);
  }
  return map;
}

export function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
