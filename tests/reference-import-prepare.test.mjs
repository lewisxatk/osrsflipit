import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createReferenceSnapshotManifest,
  prepareReferenceImport,
} from '../src/reference-import-prepare.js';
import { referenceImportTargets } from '../src/reference-import-plan.js';

const nowMs = Date.parse('2027-01-01T12:00:00.000Z');
const updatedAt = nowMs;
const generatedAt = '2027-01-01T11:00:00.000Z';

const item = (overrides = {}) => ({
  id: 4151,
  name: 'Abyssal whip',
  examine: 'A weapon from the Abyss.',
  members: true,
  tradeable: true,
  cost: 120001,
  highalch: 72000,
  stackable: false,
  noted: false,
  ...overrides,
});

const npc = (overrides = {}) => ({
  id: 415,
  name: 'Abyssal demon',
  combatLevel: 124,
  hitpoints: 150,
  attackLevel: 97,
  strengthLevel: 67,
  defenceLevel: 135,
  rangedLevel: 1,
  magicLevel: 1,
  ...overrides,
});

const datasets = () => ({
  items: [item()],
  npcs: [npc()],
});

const base = (overrides = {}) => ({
  source: 'openrs2-cache',
  revision: '2807',
  generatedAt,
  sourceComplete: true,
  datasets: datasets(),
  requiredDatasets: ['items', 'npcs'],
  dataset: 'items',
  schemaColumns: { osrs_items: [...referenceImportTargets.items.columns] },
  updatedAt,
  nowMs,
  maxAgeMs: 2 * 60 * 60 * 1000,
  ...overrides,
});

test('creates a complete manifest from measured payload arrays', () => {
  const result = createReferenceSnapshotManifest({
    source: 'openrs2-cache',
    revision: '2807',
    generatedAt,
    sourceComplete: true,
    datasets: datasets(),
  });
  assert.equal(result.accepted, true);
  assert.equal(result.manifest.complete, true);
  assert.equal(result.manifest.source, 'openrs2-cache');
  assert.equal(result.manifest.revision, '2807');
  assert.equal(result.manifest.datasets.items.recordCount, 1);
  assert.equal(result.manifest.datasets.npcs.recordCount, 1);
  assert.equal(result.manifest.datasets.items.sha256, result.actualDatasets.items.sha256);
});

test('rejects non-canonical and impossible UTC timestamps while creating the manifest', () => {
  for (const value of ['2027-01-01', '2027-02-30T12:00:00.000Z', 'not-a-date']) {
    const result = createReferenceSnapshotManifest({
      source: 'openrs2-cache',
      revision: '2807',
      generatedAt: value,
      sourceComplete: true,
      datasets: datasets(),
    });
    assert.equal(result.accepted, false);
    assert.ok(result.reasons.some(reason => reason.code === 'generated_at_invalid'));
  }
});

test('does not mark an upstream incomplete snapshot as complete', () => {
  const result = createReferenceSnapshotManifest({
    source: 'openrs2-cache',
    revision: '2807',
    generatedAt,
    sourceComplete: false,
    datasets: datasets(),
  });
  assert.equal(result.accepted, false);
  assert.equal(result.manifest, null);
  assert.ok(result.reasons.some(reason => reason.code === 'source_incomplete'));
});

test('rejects missing source or revision before preparing a manifest', () => {
  const missingSource = createReferenceSnapshotManifest({
    revision: '2807', generatedAt, sourceComplete: true, datasets: datasets(),
  });
  assert.ok(missingSource.reasons.some(reason => reason.code === 'source_missing'));

  const missingRevision = createReferenceSnapshotManifest({
    source: 'openrs2-cache', generatedAt, sourceComplete: true, datasets: datasets(),
  });
  assert.ok(missingRevision.reasons.some(reason => reason.code === 'source_revision_missing'));
});

test('rejects empty, missing or malformed data arrays during manifest measurement', () => {
  const empty = createReferenceSnapshotManifest({
    source: 'openrs2-cache',
    revision: '2807',
    generatedAt,
    sourceComplete: true,
    datasets: { items: [], npcs: [npc()] },
  });
  assert.equal(empty.accepted, false);
  assert.ok(empty.reasons.some(reason => reason.code === 'dataset_measurement_failed'));
});

test('prepares a complete item import only after snapshot and schema gates pass', () => {
  const result = prepareReferenceImport(base());
  assert.equal(result.accepted, true);
  assert.equal(result.status, 'ready_for_review');
  assert.equal(result.stage, 'complete');
  assert.equal(result.snapshotCheck.accepted, true);
  assert.equal(result.importPlan.accepted, true);
  assert.equal(result.importPlan.table, 'osrs_items');
  assert.equal(result.importPlan.rows[0].item_id, 4151);
  assert.equal(result.importPlan.rows[0].ge_limit, null);
});

test('prepares an NPC import using the same complete snapshot contract', () => {
  const result = prepareReferenceImport(base({
    dataset: 'npcs',
    schemaColumns: { osrs_npcs: [...referenceImportTargets.npcs.columns] },
  }));
  assert.equal(result.accepted, true);
  assert.equal(result.importPlan.table, 'osrs_npcs');
  assert.equal(result.importPlan.rows[0].npc_id, 415);
});

test('blocks incomplete source snapshots before record or schema planning', () => {
  const result = prepareReferenceImport(base({ sourceComplete: false }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'snapshot_manifest');
  assert.equal(result.importPlan, null);
});

test('blocks stale snapshots before import planning', () => {
  const result = prepareReferenceImport(base({
    generatedAt: '2026-12-30T11:59:59.999Z',
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'snapshot_gate');
  assert.ok(result.reasons.some(reason => reason.code === 'snapshot_stale'));
  assert.equal(result.importPlan, null);
});

test('blocks a snapshot that omits a required dataset family', () => {
  const result = prepareReferenceImport(base({
    datasets: { items: [item()] },
    requiredDatasets: ['items', 'npcs'],
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'snapshot_gate');
  assert.ok(result.reasons.some(reason => reason.code === 'required_dataset_missing'));
  assert.equal(result.importPlan, null);
});

test('does not allow importing a dataset outside the caller declared required family list', () => {
  const result = prepareReferenceImport(base({
    datasets: { ...datasets(), prayers: [{ id: 1, name: 'Rigour' }] },
    dataset: 'prayers',
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'dataset_selection');
  assert.ok(result.reasons.some(reason => reason.code === 'import_dataset_not_required'));
  assert.equal(result.importPlan, null);
});

test('blocks a selected dataset that is missing from the required snapshot before planning', () => {
  const result = prepareReferenceImport(base({
    datasets: { npcs: [npc()] },
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'snapshot_gate');
  assert.ok(result.reasons.some(reason => reason.code === 'required_dataset_missing'));
  assert.ok(result.reasons.some(reason => reason.code === 'dataset_measurement_missing'));
  assert.equal(result.importPlan, null);
});

test('blocks schema drift and malformed records after snapshot validation', () => {
  const schema = prepareReferenceImport(base({
    schemaColumns: { osrs_items: ['item_id'] },
  }));
  assert.equal(schema.accepted, false);
  assert.equal(schema.stage, 'record_preflight');
  assert.equal(schema.snapshotCheck.accepted, true);

  const malformed = prepareReferenceImport(base({
    datasets: { items: [item({ members: 'yes' })], npcs: [npc()] },
  }));
  assert.equal(malformed.accepted, false);
  assert.equal(malformed.stage, 'record_preflight');
  assert.deepEqual(malformed.importPlan.chunks, []);
});

test('never creates an import plan if the source snapshot cannot be measured', () => {
  const result = prepareReferenceImport(base({
    datasets: { items: [item({ unsupported: 1n })], npcs: [npc()] },
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'snapshot_manifest');
  assert.equal(result.importPlan, null);
});
