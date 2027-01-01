import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeReferenceImportRows } from '../src/reference-import-merge.js';

const item = (overrides = {}) => ({
  item_id: 2,
  name: 'Steel cannonball',
  examine: 'Ammo suited for a cannon.',
  members: 0,
  tradeable: 1,
  icon: null,
  value: 5,
  high_alch: null,
  ge_limit: null,
  stackable: 1,
  noted: 0,
  linked_id: null,
  data_json: JSON.stringify({
    id: 2, name: 'Steel cannonball', cost: 5, source: { data: { cost: 5 } },
  }),
  updated_at: 100,
  ...overrides,
});

const existingItem = (overrides = {}) => ({
  item_id: 2,
  name: 'Steel cannonball',
  examine: 'Old examine',
  members: 0,
  tradeable: 1,
  icon: 'Steel cannonball.png',
  value: 5,
  high_alch: 3,
  ge_limit: 11000,
  stackable: 1,
  noted: 0,
  linked_id: null,
  data_json: JSON.stringify({
    id: 2, name: 'Steel cannonball', examine: 'Old examine',
    lowalch: 2, highalch: 3, limit: 11000, icon: 'Steel cannonball.png',
    legacyWikiField: 'keep-me',
  }),
  updated_at: 50,
  ...overrides,
});

const npc = (overrides = {}) => ({
  npc_id: 415,
  name: 'Abyssal demon',
  combat_level: 124,
  hitpoints: 150,
  attack_level: 97,
  strength_level: 67,
  defence_level: 135,
  ranged_level: 1,
  magic_level: 1,
  attributes_json: null,
  data_json: JSON.stringify({
    id: 415, name: 'Abyssal demon', source: { data: { combatLevel: 124 } },
  }),
  updated_at: 100,
  ...overrides,
});

const existingNpc = (overrides = {}) => ({
  npc_id: 415,
  name: 'Abyssal demon',
  combat_level: 124,
  hitpoints: 150,
  attack_level: 97,
  strength_level: 67,
  defence_level: 135,
  ranged_level: 1,
  magic_level: 1,
  attributes_json: JSON.stringify({ slayer: true, boss: false }),
  data_json: JSON.stringify({ id: 415, oldWikiTag: 'keep-me' }),
  updated_at: 50,
  ...overrides,
});

test('preserves existing Wiki item enrichment when cache fields are unknown', () => {
  const result = mergeReferenceImportRows({
    dataset: 'items',
    incomingRows: [item({ value: 9, data_json: JSON.stringify({
      id: 2, name: 'Steel cannonball', cost: 9, icon: null,
      source: { data: { cost: 9 } },
    }) })],
    existingRows: [existingItem()],
  });
  assert.equal(result.accepted, true);
  const row = result.rows[0];
  assert.equal(row.value, 9);
  assert.equal(row.icon, 'Steel cannonball.png');
  assert.equal(row.high_alch, 3);
  assert.equal(row.ge_limit, 11000);
  const data = JSON.parse(row.data_json);
  assert.equal(data.lowalch, 2);
  assert.equal(data.highalch, 3);
  assert.equal(data.limit, 11000);
  assert.equal(data.icon, 'Steel cannonball.png');
  assert.equal(data.legacyWikiField, 'keep-me');
  assert.equal(data.cost, 9);
  assert.equal(result.updateCount, 1);
  assert.equal(result.insertCount, 0);
  assert.ok(result.preservedJsonKeyCount >= 4);
});

test('preserves legacy linked IDs when the new source intentionally leaves them unknown', () => {
  const result = mergeReferenceImportRows({
    dataset: 'items',
    incomingRows: [item()],
    existingRows: [existingItem({ linked_id: 4152 })],
  });
  assert.equal(result.accepted, true);
  assert.equal(result.rows[0].linked_id, 4152);
});

test('preserves NPC enrichment and existing optional combat fields when incoming values are null', () => {
  const result = mergeReferenceImportRows({
    dataset: 'npcs',
    incomingRows: [npc({ hitpoints: null, attack_level: null, attributes_json: null })],
    existingRows: [existingNpc()],
  });
  assert.equal(result.accepted, true);
  assert.equal(result.rows[0].hitpoints, 150);
  assert.equal(result.rows[0].attack_level, 97);
  assert.deepEqual(JSON.parse(result.rows[0].attributes_json), { slayer: true, boss: false });
  assert.equal(JSON.parse(result.rows[0].data_json).oldWikiTag, 'keep-me');
});

test('clears a stale combat level when the cache explicitly marks it as absent', () => {
  const incoming = npc({
    combat_level: null,
    attributes_json: null,
    data_json: JSON.stringify({
      id: 415, name: 'Abyssal demon',
      source: { data: { combatLevel: -1 } },
    }),
  });
  const result = mergeReferenceImportRows({
    dataset: 'npcs',
    incomingRows: [incoming],
    existingRows: [existingNpc({ combat_level: 124 })],
  });
  assert.equal(result.accepted, true);
  assert.equal(result.rows[0].combat_level, null);
  assert.deepEqual(JSON.parse(result.rows[0].attributes_json), { slayer: true, boss: false });
});

test('inserts new records and never deletes existing rows missing from the snapshot', () => {
  const result = mergeReferenceImportRows({
    dataset: 'items',
    incomingRows: [item({ item_id: 2 })],
    existingRows: [existingItem({ item_id: 2 }), existingItem({ item_id: 6 })],
  });
  assert.equal(result.accepted, true);
  assert.equal(result.updateCount, 1);
  assert.equal(result.insertCount, 0);
  assert.equal(result.untouchedExistingCount, 1);
  assert.deepEqual(result.rows.map(row => row.item_id), [2]);
});

test('blocks the entire merge if existing JSON is malformed', () => {
  const result = mergeReferenceImportRows({
    dataset: 'items',
    incomingRows: [item()],
    existingRows: [existingItem({ data_json: '{broken' })],
  });
  assert.equal(result.accepted, false);
  assert.deepEqual(result.rows, []);
  assert.ok(result.reasons.some(reason => reason.code === 'data_json_invalid'));
});

test('blocks duplicate or invalid identifiers before creating any merged rows', () => {
  const duplicate = mergeReferenceImportRows({
    dataset: 'items',
    incomingRows: [item(), item()],
  });
  assert.equal(duplicate.accepted, false);
  assert.deepEqual(duplicate.rows, []);

  const invalidExisting = mergeReferenceImportRows({
    dataset: 'items',
    incomingRows: [item()],
    existingRows: [existingItem({ item_id: 0 })],
  });
  assert.equal(invalidExisting.accepted, false);
  assert.deepEqual(invalidExisting.rows, []);
});
