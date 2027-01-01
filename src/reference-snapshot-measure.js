import { createHash } from 'node:crypto';

const isPlainRecord = value => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/**
 * Produce deterministic JSON text for the JSON data contract used by
 * reference-data exports. Object keys are sorted recursively; array order is
 * preserved. Values unsupported by JSON are rejected instead of being
 * silently dropped or coerced by JSON.stringify.
 */
export function canonicalizeReferenceJson(value, ancestors = new Set()) {
  if (value === null) return 'null';

  if (typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Reference data contains a non-finite number.');
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    if (ancestors.has(value)) throw new TypeError('Reference data contains a circular array.');
    ancestors.add(value);
    try {
      const entries = [];
      for (let index = 0; index < value.length; index += 1) {
        if (!Object.prototype.hasOwnProperty.call(value, index)) {
          throw new TypeError('Reference data contains a sparse array.');
        }
        entries.push(canonicalizeReferenceJson(value[index], ancestors));
      }
      return `[${entries.join(',')}]`;
    } finally {
      ancestors.delete(value);
    }
  }

  if (isPlainRecord(value)) {
    if (ancestors.has(value)) throw new TypeError('Reference data contains a circular object.');
    if (Object.getOwnPropertySymbols(value).length > 0) {
      throw new TypeError('Reference data contains symbol-keyed properties.');
    }

    ancestors.add(value);
    try {
      const entries = [];
      for (const key of Object.keys(value).sort()) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
          throw new TypeError('Reference data contains an accessor property.');
        }
        entries.push(
          `${JSON.stringify(key)}:${canonicalizeReferenceJson(descriptor.value, ancestors)}`
        );
      }
      return `{${entries.join(',')}}`;
    } finally {
      ancestors.delete(value);
    }
  }

  throw new TypeError(`Reference data contains an unsupported ${typeof value} value.`);
}

/**
 * Measure one dataset array. The digest is SHA-256 of the canonical JSON
 * UTF-8 bytes, with row order preserved and object keys recursively sorted.
 */
export function measureReferenceDataset(records) {
  if (!Array.isArray(records)) {
    throw new TypeError('A reference dataset must be an array of records.');
  }

  const canonicalJson = canonicalizeReferenceJson(records);
  const bytes = Buffer.byteLength(canonicalJson, 'utf8');
  const sha256 = createHash('sha256').update(canonicalJson, 'utf8').digest('hex');

  if (!Number.isSafeInteger(records.length) || records.length <= 0) {
    throw new RangeError('A reference dataset must contain at least one record.');
  }

  return {
    recordCount: records.length,
    bytes,
    sha256,
  };
}

/**
 * Measure named dataset arrays and return the exact actualDatasets shape
 * consumed by evaluateReferenceSnapshot().
 */
export function measureReferenceDatasets(datasets) {
  if (!isPlainRecord(datasets)) {
    throw new TypeError('Reference datasets must be supplied as a plain object.');
  }

  const measurements = Object.create(null);
  for (const name of Object.keys(datasets).sort()) {
    if (!name.trim()) throw new TypeError('Reference dataset names must not be empty.');
    measurements[name] = measureReferenceDataset(datasets[name]);
  }

  if (Object.keys(measurements).length === 0) {
    throw new RangeError('At least one reference dataset is required.');
  }

  return measurements;
}
