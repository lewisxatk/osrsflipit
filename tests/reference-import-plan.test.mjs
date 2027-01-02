import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createReferenceImportPlan,
  referenceImportTargets,
} from '../src/reference-import-plan.js';

const updatedAt = 1_798_819_200_000;
const itemColumns = [...referenceImportTargets.items.columns];
const npcColumns = [...referenceImportTargets.npcs.columns];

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
  attributes: ['demon', 'slayer'],
  ...overrides,
});

function plan(input = {}) {
  return createReferenceImportPlan({
    dataset: 'items',
    records: [item()],
    schemaColumns: { osrs_items: itemColumns },
    updatedAt,
    ...input,
  });
}

test('maps the explicit no-combat-level cache sentinel to SQL NULL and retains raw source JSON', () => {
  const result = createReferenceImportPlan({
    dataset: 'npcs',
    records: [{
      id: 999,
      name: 'Unattackable NPC',
      combatLevel: -1,
      hitpoints: 10,
      attack: 1,
      strength: 1,
      defence: 1,
      ranged: 1,
      magic: 1,
    }],
    schemaColumns: { osrs_npcs: [...referenceImportTargets.npcs.columns] },
    updatedAt: 1000,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.rows[0].combat_level, null);
  assert.equal(JSON.parse(result.rows[0].data_json).combatLevel, -1);
});

test('builds a write-free item import plan matching the osrs_items migration', () => {
  const result = plan();
  assert.equal(result.accepted, true);
  assert.equal(result.status, 'ready_for_review');
  assert.equal(result.table, 'osrs_items');
  assert.deepEqual(result.columns, itemColumns);
  assert.equal(result.recordCount, 1);
  assert.equal(result.rows[0].item_id, 4151);
  assert.equal(result.rows[0].value, 120001);
  assert.equal(result.rows[0].high_alch, 72000);
  assert.equal(result.rows[0].members, 1);
  assert.equal(result.rows[0].tradeable, 1);
  assert.equal(result.rows[0].ge_limit, null);
  assert.equal(result.rows[0].linked_id, null);
  assert.deepEqual(JSON.parse(result.rows[0].data_json), item());
  assert.equal(result.chunks.length, 1);
  assert.equal(result.chunks[0].length, 1);
});

test('maps an explicit GE buy limit but does not invent a missing one', () => {
  const absent = plan();
  const present = plan({ records: [item({ buy_limit: 70 })] });
  assert.equal(absent.accepted, true);
  assert.equal(absent.rows[0].ge_limit, null);
  assert.equal(present.rows[0].ge_limit, 70);
});

test('supports cache-style item ID and cost aliases without guessing relationships', () => {
  const source = item({
    cost: 100,
    highalch: 60,
    linked_id_item: 4152,
    linked_id_noted: 4152,
  });
  delete source.id;
  source.item_id = 4151;

  const result = plan({ records: [source] });
  assert.equal(result.accepted, true);
  assert.equal(result.rows[0].item_id, 4151);
  assert.equal(result.rows[0].value, 100);
  assert.equal(result.rows[0].high_alch, 60);
  assert.equal(result.rows[0].linked_id, null);
  assert.equal(JSON.parse(result.rows[0].data_json).linked_id_noted, 4152);
});

test('blocks conflicting item aliases and duplicate IDs', () => {
  const conflicting = plan({
    records: [item({ id: 1, item_id: 2 })],
  });
  assert.equal(conflicting.accepted, false);
  assert.ok(conflicting.reasons.some(reason => reason.code === 'field_alias_conflict'));

  const duplicate = plan({ records: [item(), item()] });
  assert.equal(duplicate.accepted, false);
  assert.ok(duplicate.reasons.some(reason => reason.code === 'record_id_duplicate'));
  assert.deepEqual(duplicate.rows, []);
  assert.deepEqual(duplicate.chunks, []);
});

test('rejects a missing or malformed schema instead of planning writes', () => {
  const missing = plan({ schemaColumns: {} });
  assert.equal(missing.accepted, false);
  assert.ok(missing.reasons.some(reason => reason.code === 'schema_columns_invalid'));

  const drifted = plan({
    schemaColumns: {
      osrs_items: [...itemColumns.filter(column => column !== 'ge_limit'), 'unexpected'],
    },
  });
  assert.equal(drifted.accepted, false);
  assert.ok(drifted.reasons.some(reason => reason.code === 'schema_mismatch'));
});

test('accepts PRAGMA table_info-style column objects', () => {
  const result = plan({
    schemaColumns: { osrs_items: itemColumns.map(name => ({ name })) },
  });
  assert.equal(result.accepted, true);
});

test('normalizes NPC fields to the osrs_npcs migration and preserves attributes JSON', () => {
  const result = plan({
    dataset: 'npcs',
    records: [npc()],
    schemaColumns: { osrs_npcs: npcColumns },
  });
  assert.equal(result.accepted, true);
  assert.equal(result.table, 'osrs_npcs');
  assert.equal(result.rows[0].npc_id, 415);
  assert.equal(result.rows[0].combat_level, 124);
  assert.equal(result.rows[0].attack_level, 97);
  assert.deepEqual(JSON.parse(result.rows[0].attributes_json), ['demon', 'slayer']);
  assert.deepEqual(JSON.parse(result.rows[0].data_json), npc());
});

test('does not turn absent NPC stats into zero', () => {
  const source = npc();
  delete source.rangedLevel;
  delete source.magicLevel;
  const result = plan({
    dataset: 'npcs',
    records: [source],
    schemaColumns: { osrs_npcs: npcColumns },
  });
  assert.equal(result.accepted, true);
  assert.equal(result.rows[0].ranged_level, null);
  assert.equal(result.rows[0].magic_level, null);
});

test('blocks invalid record shapes, invalid field types and non-JSON payloads', () => {
  const invalid = plan({
    records: [
      item(),
      null,
      item({ id: -1 }),
      item({ members: 'yes' }),
      item({ examine: 7 }),
      item({ icon: undefined }),
    ],
  });
  assert.equal(invalid.accepted, false);
  assert.deepEqual(invalid.rows, []);
  assert.deepEqual(invalid.chunks, []);
  assert.ok(invalid.reasons.some(reason => reason.code === 'record_invalid'));
  assert.ok(invalid.reasons.some(reason => reason.code === 'record_not_canonical_json'));
});

test('blocks invalid update timestamps, batch sizes and record limits', () => {
  const badTimestamp = plan({ updatedAt: 0 });
  assert.equal(badTimestamp.accepted, false);
  assert.ok(badTimestamp.reasons.some(reason => reason.code === 'updated_at_invalid'));

  const badBatch = plan({ batchSize: 101 });
  assert.equal(badBatch.accepted, false);
  assert.ok(badBatch.reasons.some(reason => reason.code === 'batch_size_invalid'));

  const badLimit = plan({ maxRecords: 100001 });
  assert.equal(badLimit.accepted, false);
  assert.ok(badLimit.reasons.some(reason => reason.code === 'max_records_invalid'));
});

test('rejects an empty or oversized snapshot', () => {
  const empty = plan({ records: [] });
  assert.equal(empty.accepted, false);
  assert.ok(empty.reasons.some(reason => reason.code === 'records_empty'));

  const oversized = plan({
    records: [item(), item({ id: 2 })],
    maxRecords: 1,
  });
  assert.equal(oversized.accepted, false);
  assert.ok(oversized.reasons.some(reason => reason.code === 'record_limit_exceeded'));
});

test('sorts IDs deterministically and splits rows into bounded batches', () => {
  const result = plan({
    records: [item({ id: 30 }), item({ id: 10 }), item({ id: 20 })],
    batchSize: 2,
  });
  assert.equal(result.accepted, true);
  assert.deepEqual(result.rows.map(row => row.item_id), [10, 20, 30]);
  assert.equal(result.batchCount, 2);
  assert.deepEqual(result.chunks.map(chunk => chunk.length), [2, 1]);
});

test('requires a supported dataset and explicit schema introspection', () => {
  const unsupported = plan({ dataset: 'prayers' });
  assert.equal(unsupported.accepted, false);
  assert.ok(unsupported.reasons.some(reason => reason.code === 'dataset_unsupported'));
});
