import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  canonicalizeReferenceJson,
  measureReferenceDataset,
  measureReferenceDatasets,
} from '../src/reference-snapshot-measure.js';

test('canonical JSON sorts object keys recursively and preserves array order', () => {
  const value = [{ z: 1, nested: { y: true, a: 'hello' }, a: 2 }];
  assert.equal(
    canonicalizeReferenceJson(value),
    '[{"a":2,"nested":{"a":"hello","y":true},"z":1}]'
  );
});

test('object key order does not change canonical output or SHA-256', () => {
  const first = [{ id: 1, name: 'Abyssal whip', stats: { slash: 82, speed: 4 } }];
  const second = [{ stats: { speed: 4, slash: 82 }, name: 'Abyssal whip', id: 1 }];
  assert.equal(
    measureReferenceDataset(first).sha256,
    measureReferenceDataset(second).sha256
  );
});

test('array order changes the digest because record order is part of the snapshot', () => {
  const first = [{ id: 1 }, { id: 2 }];
  const second = [{ id: 2 }, { id: 1 }];
  assert.notEqual(
    measureReferenceDataset(first).sha256,
    measureReferenceDataset(second).sha256
  );
});

test('returns positive row count, UTF-8 byte length and the SHA-256 digest', () => {
  const records = [{ id: 1, name: 'Dragon scimitar 🐉' }];
  const canonical = canonicalizeReferenceJson(records);
  const measurement = measureReferenceDataset(records);
  assert.equal(measurement.recordCount, 1);
  assert.equal(measurement.bytes, Buffer.byteLength(canonical, 'utf8'));
  assert.equal(
    measurement.sha256,
    createHash('sha256').update(canonical, 'utf8').digest('hex')
  );
});

test('measures multiple named datasets in stable name order', () => {
  const measured = measureReferenceDatasets({
    npcs: [{ id: 415 }],
    items: [{ id: 4151 }],
  });
  assert.deepEqual(Object.keys(measured), ['items', 'npcs']);
  assert.equal(measured.items.recordCount, 1);
  assert.equal(measured.npcs.recordCount, 1);
});

test('rejects non-array datasets and empty record arrays', () => {
  assert.throws(() => measureReferenceDataset({ id: 1 }), /must be an array/);
  assert.throws(() => measureReferenceDataset([]), /at least one record/);
});

test('keeps prototype-like dataset names as ordinary own data keys', () => {
  const datasets = JSON.parse('{"__proto__":[{"id":1}]}');
  const measured = measureReferenceDatasets(datasets);
  assert.equal(Object.getPrototypeOf(measured), null);
  assert.equal(Object.prototype.hasOwnProperty.call(measured, '__proto__'), true);
  assert.equal(measured.__proto__.recordCount, 1);
});

test('rejects empty dataset collections and invalid dataset containers', () => {
  assert.throws(() => measureReferenceDatasets({}), /At least one/);
  assert.throws(() => measureReferenceDatasets([]), /plain object/);
  assert.throws(() => measureReferenceDatasets(null), /plain object/);
});

test('rejects undefined, functions, symbols and bigint instead of silently dropping them', () => {
  for (const value of [undefined, () => {}, Symbol('x'), 1n]) {
    assert.throws(() => canonicalizeReferenceJson(value), /unsupported/);
  }
  assert.throws(() => canonicalizeReferenceJson({ value: undefined }), /unsupported/);
});

test('rejects NaN and infinite numeric values', () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.throws(() => canonicalizeReferenceJson(value), /non-finite/);
  }
});

test('rejects sparse arrays, circular data, accessors and symbol-keyed properties', () => {
  const sparse = [];
  sparse.length = 1;
  assert.throws(() => canonicalizeReferenceJson(sparse), /sparse array/);

  const circular = {};
  circular.self = circular;
  assert.throws(() => canonicalizeReferenceJson(circular), /circular object/);

  const accessor = {};
  Object.defineProperty(accessor, 'secret', { enumerable: true, get: () => 1 });
  assert.throws(() => canonicalizeReferenceJson(accessor), /accessor property/);

  const symbolKeyed = { [Symbol('hidden')]: 1 };
  assert.throws(() => canonicalizeReferenceJson(symbolKeyed), /symbol-keyed/);
});

test('rejects non-plain objects and dataset names that are blank', () => {
  assert.throws(() => canonicalizeReferenceJson(new Date()), /unsupported/);
  assert.throws(() => measureReferenceDatasets({ ' ': [{ id: 1 }] }), /names must not be empty/);
});

test('uses the exact measured values accepted by the snapshot gate', async () => {
  const { evaluateReferenceSnapshot } = await import('../src/reference-snapshot-gate.js');
  const datasets = {
    items: [{ id: 4151, name: 'Abyssal whip' }],
    npcs: [{ id: 415, name: 'Abyssal demon' }],
  };
  const actualDatasets = measureReferenceDatasets(datasets);
  const nowMs = Date.parse('2027-01-01T12:00:00.000Z');
  const manifest = {
    source: 'openrs2-cache',
    revision: '2807',
    generatedAt: '2027-01-01T10:00:00.000Z',
    complete: true,
    datasets: {
      items: actualDatasets.items,
      npcs: actualDatasets.npcs,
    },
  };
  const result = evaluateReferenceSnapshot({
    manifest,
    actualDatasets,
    requiredDatasets: ['items', 'npcs'],
    nowMs,
    maxAgeMs: 24 * 60 * 60 * 1000,
  });
  assert.equal(result.accepted, true);
});
