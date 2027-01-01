import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOpenRs2SnapshotReport } from '../src/openrs2-snapshot-report.js';

const selection = () => ({
  selected: { id: 2807, scope: 'runescape', timestamp: '2027-01-01T10:00:00Z' },
  revision: { id: 2807, build: 243 },
  generatedAt: '2027-01-01T10:00:00.000Z',
  rejected: [{ cacheId: 2808, reasons: [{ code: 'cache_groups_incomplete' }] }],
});
const entities = () => [
  { type: 'item', id: 4151, name: 'Abyssal whip', kind: 'item', data: { cost: 120001, members: true, tradeable: true, params: { 10: 82 } } },
  { type: 'item', id: 4152, name: 'Abyssal whip', kind: 'noted', data: { cost: 120001, members: true, tradeable: true, stackable: true } },
  { type: 'npc', id: 415, name: 'Abyssal demon', kind: 'npc', data: { combatLevel: 124, hitpoints: 150, attack: 97, strength: 67 } },
];
const relations = () => [{ type: 'item', from: 4151, relation: 'noted_form', to: 4152 }];
const base = (overrides = {}) => ({
  selection: selection(), databaseMeta: { cacheId: '2807', build: '243', schema: '6' },
  integrityCheck: 'ok', foreignKeyViolations: [], entities: entities(),
  relations: relations(), decoderExitCode: 0, upstreamCommit: 'a'.repeat(40),
  nowMs: Date.parse('2027-01-01T12:00:00.000Z'), ...overrides,
});

test('creates a metadata-only report for a complete, revision-matched decode', () => {
  const result = buildOpenRs2SnapshotReport(base());
  assert.equal(result.accepted, true);
  assert.equal(result.status, 'ready_for_review');
  assert.deepEqual(result.report.sourceRevision, { id: 2807, build: 243 });
  assert.equal(result.report.decoder.completed, true);
  assert.equal(result.report.counts.items, 2);
  assert.equal(result.report.counts.npcs, 1);
  assert.equal(result.report.counts.relations, 1);
  assert.equal(result.report.counts.sourceRelations, 1);
  assert.deepEqual(result.report.counts.excludedSentinelEntities, { items: 0, npcs: 0 });
  assert.equal(result.report.counts.excludedSentinelRelations, 0);
  assert.equal(result.report.datasets.items.recordCount, 2);
  assert.match(result.report.datasets.items.sha256, /^[a-f0-9]{64}$/);
  assert.equal(result.report.importPreflight.schemaSource, 'repository-migration-contract');
  assert.equal(result.report.importPreflight.liveD1SchemaVerified, false);
  assert.equal(result.report.importPreflight.datasets.items.accepted, true);
  assert.equal(result.report.importPreflight.datasets.items.recordCount, 2);
  assert.equal(result.report.importPreflight.datasets.npcs.accepted, true);
  assert.equal(result.report.importPreflight.datasets.npcs.recordCount, 1);
  assert.equal(result.report.rawDataPublished, false);
  assert.equal(Object.hasOwn(result.report, 'items'), false);
});
test('blocks a cache snapshot older than the 30-day freshness window', () => {
  const result = buildOpenRs2SnapshotReport(base({
    nowMs: Date.parse('2027-02-01T12:00:00.000Z'),
    maxSourceAgeMs: 30 * 24 * 60 * 60 * 1000,
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'source_freshness');
  assert.ok(result.reasons.some(reason => reason.code === 'source_snapshot_stale'));
});

test('blocks a cache timestamp too far in the future', () => {
  const result = buildOpenRs2SnapshotReport(base({
    selection: { ...selection(), generatedAt: '2027-01-02T12:00:00.000Z' },
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'source_freshness');
  assert.ok(result.reasons.some(reason => reason.code === 'source_timestamp_in_future'));
});

test('blocks a failed decoder process', () => {
  const result = buildOpenRs2SnapshotReport(base({ decoderExitCode: 1 }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'decoder_completion');
  assert.equal(result.report, null);
});
test('blocks database metadata from another cache revision', () => {
  const result = buildOpenRs2SnapshotReport(base({ databaseMeta: { cacheId: '2806', build: '243' } }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'decoder_revision');
});
test('blocks an integrity check failure or foreign-key violations', () => {
  assert.equal(buildOpenRs2SnapshotReport(base({ integrityCheck: 'malformed' })).stage, 'database_integrity');
  assert.equal(buildOpenRs2SnapshotReport(base({ foreignKeyViolations: [{ table: 'entities', rowid: 1 }] })).stage, 'database_integrity');
});
test('blocks malformed or dangling cache relationships before measuring data', () => {
  const result = buildOpenRs2SnapshotReport(base({
    relations: [{ type: 'item', from: 4151, relation: 'noted_form', to: 999999 }],
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'entity_adaptation');
  assert.equal(result.report, null);
});
test('blocks the snapshot when a dataset fails the migration-schema import preflight', () => {
  const result = buildOpenRs2SnapshotReport(base({
    entities: [
      { type: 'item', id: 4151, name: 'Bad item', kind: 'item', data: { cost: 'not-a-number' } },
      ...entities().slice(1),
    ],
  }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'import_preflight');
  assert.equal(result.report, null);
  assert.equal(result.reasons[0].dataset, 'items');
});

test('blocks missing decoder provenance', () => {
  const result = buildOpenRs2SnapshotReport(base({ upstreamCommit: 'main' }));
  assert.equal(result.accepted, false);
  assert.equal(result.stage, 'decoder_provenance');
});
