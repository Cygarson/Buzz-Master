export interface FirestoreRestValue {
  nullValue?: null | string;
  booleanValue?: boolean;
  integerValue?: string | number;
  doubleValue?: number | string;
  timestampValue?: string;
  stringValue?: string;
  arrayValue?: {
    values?: FirestoreRestValue[];
  };
  mapValue?: {
    fields?: Record<string, FirestoreRestValue>;
  };
}

export interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
  createTime?: string;
  updateTime?: string;
}

export function decodeFirestoreRestValue(value: FirestoreRestValue | undefined): unknown {
  if (!value || typeof value !== 'object') return null;
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return Boolean(value.booleanValue);
  if ('stringValue' in value) return value.stringValue ?? '';
  if ('integerValue' in value) {
    const num = Number(value.integerValue);
    return Number.isFinite(num) ? num : 0;
  }
  if ('doubleValue' in value) {
    const num = Number(value.doubleValue);
    return Number.isFinite(num) ? num : 0;
  }
  if ('timestampValue' in value) {
    const ms = typeof value.timestampValue === 'string' ? Date.parse(value.timestampValue) : NaN;
    return Number.isFinite(ms) ? ms : null;
  }
  if ('arrayValue' in value) {
    const items = value.arrayValue?.values;
    if (!Array.isArray(items)) return [];
    return items.map((item) => decodeFirestoreRestValue(item));
  }
  if ('mapValue' in value) {
    const fields = value.mapValue?.fields;
    if (!fields || typeof fields !== 'object') return {};
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(fields)) {
      out[key] = decodeFirestoreRestValue(entry);
    }
    return out;
  }
  return null;
}

export function decodeFirestoreRestDocument(
  doc: FirestoreRestDocument | null | undefined,
): Record<string, unknown> | null {
  if (!doc || typeof doc !== 'object' || !doc.fields || typeof doc.fields !== 'object') {
    return null;
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(doc.fields)) {
    out[key] = decodeFirestoreRestValue(entry);
  }
  return out;
}
