import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prepareOpenRs2ReferenceImport,
} from '../src/openrs2-reference-import.js';
import { referenceImportTargets } from '../src/reference-import-plan.js';

const nowMs = Date.parse('2027-01-01T12:00:00.000Z');
const updatedAt = nowMs;

const cache = (overrides = {}) => ({
  id: 2807,
  scope: 'runescape',
  game: 'oldschool',
  environment: 'live',
  language: 'en',
  timestamp: '2027-01-01T10:00:00Z',
  indexes: 25,
  valid_indexes: 25,
  groups: 121759,
  valid_groups: 121759,
  disk_store_valid: true,
  builds: [{ major: 243, minor: null }],
  ...overrides,
});

const item = () => ({
  id: 4151,
  name: 'Abyssal whip',
  cost: 120001,
  highalch: 72000,
  members: true,
  tradeable: true,
});

const npc = () => ({
  id: 415,
  name: 'Abyssal demon',
  combatLevel: 124,
  hitpoints: 150,
});

const datasets = () => ({ items: [item()], npcs: [npc()] });

const base = (overrides = {}) => ({
  caches: [cache()],
  decodedRevision: { id: 2807, build: 243 },
  decoderComplete: true,
  datasets: datasets(),
  requiredDatasets: ['items', 'npcs'],
  dataset: 'items',
  schemaColumns: { osrs_items: [...referenceImportTargets.items.columns] },
  updatedAt,
  nowMs,
  maxAgeMs: 24 * 60 * 60 * 1000,
  ...overrides,
});

test('prepares an OpenRS2 import only for the selected complete cache revision', () => {
  const result = prepareOpenRs2ReferenceImport(base());
  assert.equal(result.accepted, true);
  assert.equal(result.status, 'ready_for_review');
  assert.equal(result.stage, 'complete');
  assert.deepEqual(result.sourceSelection.revision, { id: 2807, build: 243 });
  assert.equal(result.manifest.source, 'openrs2-cache');
  assert.equal(result.manifest.revision, 'build-243-cache-2807');
  assert.equal(result.manifest.generatedAt, '2027-01-01T10:00:00.000Z');
  assert.equal(result.importPlan.table, 'osrs_items');
});

test('selects the latest complete game build, skipping a newer partial upload', () => {
  const latestComplete = cache({ id: 2808, builds: [{ major: 244, minor: null }] });
  const newerPartial = cache({ id: 2809, builds: [{ major: 245, minor: null }], valid_groups: 1 });
  const result = prepareOpenRs2ReferenceImport(base({
    caches: [cache(), latestComplete, newerPartial],
    decodedRevision: { id: 2808, build: 244 },
  }));
  assert.equal(result.accepted, true);
  assert.deepEqual(result.sourceSelection.revision, { id: 2808, build: 244 });
  assert.equal(result.sourceSelection.rejectedCacheCount, 1);
});

test('does not select a later-imported old build over the newer game build', () => {
  const lateOldBuild = cache({ id: 2900, builds: [{ major: 200, minor: null }] });
  const result = prepareOpenRs2ReferenceImport(base({
    caches: [lateOldBuild, cache()],
  }));
  assert.equal(result.accepted, true);
  assert.deepEqual(result.sourceSelection.revision, { id: 2807, build: 243 });
});

test('blocks when no complete cache exists', () => {
  const result = prepareOpenRs2ReferenceImport(base({
    caches: [cache({ valid_groups: 0 })],
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'source_selection');
  assert.equal(result.importPlan, null);
});

test('blocks decoded output from a revision other than the selected latest cache', () => {
  const result = prepareOpenRs2ReferenceImport(base({
    caches: [cache(), cache({ id: 2808, builds: [{ major: 244, minor: null }] })],
    decodedRevision: { id: 2807, build: 243 },
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'decode_revision');
  assert.ok(result.reasons.some(reason => reason.code === 'decoded_revision_mismatch'));
  assert.equal(result.importPlan, null);
});

test('blocks incomplete decoder output even when the underlying cache is complete', () => {
  const result = prepareOpenRs2ReferenceImport(base({ decoderComplete: false }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'decoder_completion');
  assert.ok(result.reasons.some(reason => reason.code === 'decoder_incomplete'));
  assert.equal(result.importPlan, null);
});

test('blocks stale OpenRS2 cache snapshots using the source timestamp', () => {
  const result = prepareOpenRs2ReferenceImport(base({
    caches: [cache({ timestamp: '2026-12-30T00:00:00Z' })],
    nowMs,
    maxAgeMs: 24 * 60 * 60 * 1000,
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'snapshot_gate');
  assert.ok(result.reasons.some(reason => reason.code === 'snapshot_stale'));
  assert.equal(result.importPlan, null);
});

test('blocks incomplete required output families before creating an import plan', () => {
  const result = prepareOpenRs2ReferenceImport(base({
    datasets: { items: [item()] },
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'snapshot_gate');
  assert.equal(result.importPlan, null);
});

test('blocks malformed records after cache, decoder and snapshot gates pass', () => {
  const result = prepareOpenRs2ReferenceImport(base({
    datasets: { items: [{ ...item(), members: 'yes' }], npcs: [npc()] },
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'record_preflight');
  assert.equal(result.snapshotCheck.accepted, true);
  assert.deepEqual(result.importPlan.chunks, []);
});
