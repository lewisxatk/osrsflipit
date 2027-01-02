import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateReferenceSnapshot } from '../src/reference-snapshot-gate.js';

const nowMs = Date.parse('2027-01-01T12:00:00.000Z');
const digest = 'a'.repeat(64);
const otherDigest = 'b'.repeat(64);

function manifest(overrides = {}) {
  return {
    source: 'openrs2-cache',
    revision: '2807',
    generatedAt: '2027-01-01T10:00:00.000Z',
    complete: true,
    datasets: {
      items: { recordCount: 35096, bytes: 18000000, sha256: digest },
      npcs: { recordCount: 17028, bytes: 9000000, sha256: digest },
    },
    ...overrides,
  };
}

function actualDatasets(overrides = {}) {
  return {
    items: { recordCount: 35096, sha256: digest },
    npcs: { recordCount: 17028, sha256: digest },
    ...overrides,
  };
}

function evaluate(input = {}) {
  return evaluateReferenceSnapshot({
    manifest: manifest(),
    actualDatasets: actualDatasets(),
    requiredDatasets: ['items', 'npcs'],
    nowMs,
    maxAgeMs: 24 * 60 * 60 * 1000,
    ...input,
  });
}

test('accepts a complete, fresh snapshot whose required dataset measurements match', () => {
  const result = evaluate();
  assert.equal(result.accepted, true);
  assert.deepEqual(result.reasons, []);
  assert.equal(result.snapshotAgeMs, 2 * 60 * 60 * 1000);
  assert.deepEqual(result.datasetsChecked, ['items', 'npcs']);
  assert.equal(result.source, 'openrs2-cache');
  assert.equal(result.revision, '2807');
});

test('rejects an invalid or absent manifest without throwing', () => {
  const result = evaluate({ manifest: null });
  assert.equal(result.accepted, false);
  assert.ok(result.reasons.some(reason => reason.code === 'manifest_invalid'));
});

test('requires a source and source revision', () => {
  const result = evaluate({
    manifest: manifest({ source: ' ', revision: '' }),
  });
  assert.ok(result.reasons.some(reason => reason.code === 'source_missing'));
  assert.ok(result.reasons.some(reason => reason.code === 'source_revision_missing'));
});

test('rejects snapshots that are not explicitly marked complete', () => {
  const result = evaluate({ manifest: manifest({ complete: false }) });
  assert.ok(result.reasons.some(reason => reason.code === 'snapshot_incomplete'));
});

test('rejects missing, malformed, timezone-free or impossible generation timestamps', () => {
  for (const generatedAt of [
    undefined,
    '2027-01-01',
    '2027-02-30T12:00:00.000Z',
    'not-a-date',
  ]) {
    const bad = manifest();
    bad.generatedAt = generatedAt;
    const result = evaluate({ manifest: bad });
    assert.ok(result.reasons.some(reason => reason.code === 'generated_at_invalid'));
  }
});

test('rejects a snapshot older than the caller freshness window', () => {
  const result = evaluate({
    manifest: manifest({ generatedAt: '2026-12-30T11:59:59.999Z' }),
    maxAgeMs: 24 * 60 * 60 * 1000,
  });
  assert.ok(result.reasons.some(reason => reason.code === 'snapshot_stale'));
});

test('rejects timestamps beyond the permitted future clock skew', () => {
  const result = evaluate({
    manifest: manifest({ generatedAt: '2027-01-01T12:10:00.000Z' }),
    maxFutureSkewMs: 60 * 1000,
  });
  assert.ok(result.reasons.some(reason => reason.code === 'snapshot_from_future'));
});

test('allows a small configured future clock skew', () => {
  const result = evaluate({
    manifest: manifest({ generatedAt: '2027-01-01T12:00:30.000Z' }),
    maxFutureSkewMs: 60 * 1000,
  });
  assert.equal(result.accepted, true);
});

test('requires every declared import dataset in both the manifest and the measured payloads', () => {
  const result = evaluate({
    requiredDatasets: ['items', 'npcs', 'prayers'],
  });
  assert.ok(result.reasons.some(reason =>
    reason.code === 'required_dataset_missing' && reason.dataset === 'prayers'
  ));
  assert.ok(result.reasons.some(reason =>
    reason.code === 'dataset_measurement_missing' && reason.dataset === 'prayers'
  ));
});

test('rejects empty required datasets and malformed row counts', () => {
  const bad = manifest();
  bad.datasets.items.recordCount = 0;
  bad.datasets.npcs.recordCount = 1.5;
  const result = evaluate({ manifest: bad });
  assert.ok(result.reasons.some(reason =>
    reason.code === 'dataset_record_count_invalid' && reason.dataset === 'items'
  ));
  assert.ok(result.reasons.some(reason =>
    reason.code === 'dataset_record_count_invalid' && reason.dataset === 'npcs'
  ));
});

test('requires a SHA-256 digest for every required manifest dataset', () => {
  const bad = manifest();
  bad.datasets.items.sha256 = 'not-a-digest';
  delete bad.datasets.npcs.sha256;
  const result = evaluate({ manifest: bad });
  assert.equal(result.reasons.filter(reason => reason.code === 'dataset_checksum_invalid').length, 2);
});

test('rejects payload measurements with invalid counts or digests', () => {
  const result = evaluate({
    actualDatasets: {
      items: { recordCount: 0, sha256: digest },
      npcs: { recordCount: 17028, sha256: 'bad' },
    },
  });
  assert.ok(result.reasons.some(reason => reason.code === 'dataset_measurement_count_invalid'));
  assert.ok(result.reasons.some(reason => reason.code === 'dataset_measurement_checksum_invalid'));
});

test('rejects a measured row count that differs from the snapshot manifest', () => {
  const result = evaluate({
    actualDatasets: actualDatasets({
      items: { recordCount: 35095, sha256: digest },
    }),
  });
  assert.ok(result.reasons.some(reason =>
    reason.code === 'dataset_record_count_mismatch' && reason.dataset === 'items'
  ));
});

test('rejects a measured payload checksum that differs from the snapshot manifest', () => {
  const result = evaluate({
    actualDatasets: actualDatasets({
      npcs: { recordCount: 17028, sha256: otherDigest },
    }),
  });
  assert.ok(result.reasons.some(reason =>
    reason.code === 'dataset_checksum_mismatch' && reason.dataset === 'npcs'
  ));
});

test('requires actual payload measurements and does not trust manifest digests alone', () => {
  const result = evaluate({ actualDatasets: undefined });
  assert.equal(result.accepted, false);
  assert.ok(result.reasons.some(reason => reason.code === 'actual_datasets_invalid'));
  assert.ok(result.reasons.filter(reason => reason.code === 'dataset_measurement_missing').length === 2);
});

test('rejects malformed optional byte-size metadata when present', () => {
  const bad = manifest();
  bad.datasets.items.bytes = -1;
  const result = evaluate({ manifest: bad });
  assert.ok(result.reasons.some(reason =>
    reason.code === 'dataset_bytes_invalid' && reason.dataset === 'items'
  ));
});

test('rejects duplicate required dataset names and invalid gate settings', () => {
  const duplicate = evaluate({ requiredDatasets: ['items', 'items'] });
  assert.ok(duplicate.reasons.some(reason => reason.code === 'required_dataset_duplicated'));

  const invalidOptions = evaluate({ maxAgeMs: -1, maxFutureSkewMs: -1, nowMs: -1 });
  assert.ok(invalidOptions.reasons.some(reason => reason.code === 'max_age_ms_invalid'));
  assert.ok(invalidOptions.reasons.some(reason => reason.code === 'max_future_skew_ms_invalid'));
  assert.ok(invalidOptions.reasons.some(reason => reason.code === 'now_ms_invalid'));
});

test('does not count a missing manifest dataset as a successful import', () => {
  const result = evaluate({ manifest: manifest({ datasets: null }) });
  assert.equal(result.accepted, false);
  assert.ok(result.reasons.some(reason => reason.code === 'datasets_manifest_invalid'));
  assert.ok(result.reasons.some(reason => reason.code === 'required_dataset_missing'));
});
