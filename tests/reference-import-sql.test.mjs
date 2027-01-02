import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bindReferenceUpsertRow,
  buildReferenceUpsertSql,
  prepareReferenceUpsertBatch,
} from '../src/reference-import-sql.js';
import { mergeReferenceImportRows } from '../src/reference-import-merge.js';
import { referenceImportTargets } from '../src/reference-import-plan.js';

const itemRow = () => ({
  item_id: 2, name: 'Steel cannonball', examine: 'Ammo.',
  members: 0, tradeable: 1, icon: 'Steel cannonball.png', value: 9,
  high_alch: 3, ge_limit: 11000, stackable: 1, noted: 0, linked_id: null,
  data_json: '{"id":2}', updated_at: 100,
});
const npcRow = () => ({
  npc_id: 415, name: 'Abyssal demon', combat_level: 124, hitpoints: 150,
  attack_level: 97, strength_level: 67, defence_level: 135, ranged_level: 1,
  magic_level: 1, attributes_json: '{"slayer":true}', data_json: '{"id":415}',
  updated_at: 100,
});

test('builds a parameterised item upsert with conflict updates for every non-ID field', () => {
  const sql = buildReferenceUpsertSql('items');
  assert.match(sql, /^INSERT INTO osrs_items/);
  assert.match(sql, /ON CONFLICT\(item_id\) DO UPDATE SET/);
  assert.match(sql, /icon = excluded\.icon/);
  assert.match(sql, /high_alch = excluded\.high_alch/);
  assert.match(sql, /ge_limit = excluded\.ge_limit/);
  assert.equal((sql.match(/\?/g) || []).length, referenceImportTargets.items.columns.length);
  assert.doesNotMatch(sql, /Steel cannonball|VALUES \(2/);
});

test('binds item and NPC rows in exact schema-column order', () => {
  const item = bindReferenceUpsertRow('items', itemRow());
  const npc = bindReferenceUpsertRow('npcs', npcRow());
  assert.equal(item.accepted, true);
  assert.equal(npc.accepted, true);
  assert.equal(item.values.length, referenceImportTargets.items.columns.length);
  assert.equal(npc.values.length, referenceImportTargets.npcs.columns.length);
  assert.equal(item.values[0], 2);
  assert.equal(item.values[6], 9);
  assert.equal(npc.values[0], 415);
  assert.equal(npc.values[2], 124);
});

test('rejects missing and undefined columns rather than binding accidental nulls', () => {
  const missing = bindReferenceUpsertRow('items', { ...itemRow(), icon: undefined });
  assert.equal(missing.accepted, false);
  assert.ok(missing.reasons.some(reason => reason.code === 'row_column_missing' && reason.column === 'icon'));
});

test('prepares at most 100 parameterised statements and blocks an entire malformed batch', () => {
  const makeMerge = rows => mergeReferenceImportRows({
    dataset: 'items',
    incomingRows: rows,
    existingRows: [],
  });
  const good = prepareReferenceUpsertBatch('items', makeMerge(Array.from({ length: 100 }, (_, i) => itemRowWithId(i + 1))));
  assert.equal(good.accepted, true);
  assert.equal(good.statements.length, 100);

  const tooMany = prepareReferenceUpsertBatch('items', makeMerge(Array.from({ length: 101 }, (_, i) => itemRowWithId(i + 1))));
  assert.equal(tooMany.accepted, false);
  assert.equal(tooMany.statements.length, 0);

  const malformedMerge = makeMerge([itemRow(), { ...itemRow(), item_id: 0 }]);
  const malformed = prepareReferenceUpsertBatch('items', malformedMerge);
  assert.equal(malformed.accepted, false);
  assert.equal(malformed.statements.length, 0);

  const duplicateMerge = makeMerge([itemRow(), itemRow()]);
  const duplicate = prepareReferenceUpsertBatch('items', duplicateMerge);
  assert.equal(duplicate.accepted, false);
  assert.equal(duplicate.statements.length, 0);

  const rawRows = prepareReferenceUpsertBatch('items', [itemRow()]);
  assert.equal(rawRows.accepted, false);
  assert.ok(rawRows.reasons.some(reason => reason.code === 'merge_result_required'));
});

function itemRowWithId(id) {
  return { ...itemRow(), item_id: id };
}
