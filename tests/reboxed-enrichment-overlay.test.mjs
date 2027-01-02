import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareReboxedEnrichmentOverlay } from '../src/reboxed-enrichment-overlay.js';

const incomingItem = (id, overrides = {}) => ({
  item_id: id,
  name: 'Abyssal whip',
  examine: null,
  members: 1,
  tradeable: 1,
  icon: null,
  value: 120001,
  high_alch: null,
  ge_limit: null,
  stackable: 0,
  noted: 0,
  linked_id: null,
  data_json: JSON.stringify({
    id, name: 'Abyssal whip', cost: 120001, highalch: null,
    buy_limit: null, icon: null, equipment: { attack_slash: 82 },
  }),
  updated_at: 100,
  ...overrides,
});

const existingItem = (id, overrides = {}) => ({
  item_id: id,
  name: 'Abyssal whip',
  examine: 'A weapon from the Abyss.',
  members: 1,
  tradeable: 1,
  icon: 'Abyssal whip.png',
  value: 120001,
  high_alch: 0,
  ge_limit: 70,
  stackable: 0,
  noted: 0,
  linked_id: null,
  data_json: JSON.stringify({
    id, name: 'Abyssal whip', oldWikiNotes: 'keep', icon: 'Abyssal whip.png',
    highalch: 0, limit: 70,
  }),
  updated_at: 50,
  ...overrides,
});

const incomingNpc = (id, overrides = {}) => ({
  npc_id: id,
  name: 'Abyssal demon',
  combat_level: null,
  hitpoints: null,
  attack_level: null,
  strength_level: null,
  defence_level: null,
  ranged_level: null,
  magic_level: null,
  attributes_json: null,
  data_json: JSON.stringify({ id, name: 'Abyssal demon', incomplete: true }),
  updated_at: 100,
  ...overrides,
});
const existingNpc = (id, overrides = {}) => ({
  npc_id: id,
  name: 'Abyssal demon',
  combat_level: 124,
  hitpoints: 150,
  attack_level: 97,
  strength_level: 67,
  defence_level: 135,
  ranged_level: 1,
  magic_level: 1,
  attributes_json: JSON.stringify({ slayer: true, undead: true }),
  data_json: JSON.stringify({ id, max_hit: 8, sourceTag: 'canonical-cache' }),
  updated_at: 50,
  ...overrides,
});

test('enrichment overlay updates matches only and never inserts Reboxed-only items', () => {
  const result = prepareReboxedEnrichmentOverlay({
    dataset: 'items',
    incomingRows: [incomingItem(4151), incomingItem(4152)],
    existingRows: [existingItem(4151)],
  });
  assert.equal(result.accepted, true);
  assert.equal(result.matchedCount, 1);
  assert.equal(result.unmatchedCount, 1);
  assert.equal(result.insertCount, 0);
  assert.equal(result.updateCount, 1);
  assert.deepEqual(result.rows.map(row => row.item_id), [4151]);
  assert.equal(result.rows[0].icon, 'Abyssal whip.png');
  assert.equal(result.rows[0].high_alch, 0);
  assert.equal(result.rows[0].ge_limit, 70);
  const data = JSON.parse(result.rows[0].data_json);
  assert.equal(data.oldWikiNotes, 'keep');
  assert.equal(data.equipment.attack_slash, 82);
});

test('incomplete NPC enrichment retains existing combat stats and attributes', () => {
  const result = prepareReboxedEnrichmentOverlay({
    dataset: 'npcs',
    incomingRows: [incomingNpc(415), incomingNpc(999)],
    existingRows: [existingNpc(415)],
  });
  assert.equal(result.accepted, true);
  assert.equal(result.matchedCount, 1);
  assert.equal(result.unmatchedCount, 1);
  assert.equal(result.incompleteMatches, 1);
  assert.equal(result.insertCount, 0);
  assert.equal(result.rows[0].combat_level, 124);
  assert.equal(result.rows[0].hitpoints, 150);
  assert.equal(result.rows[0].attack_level, 97);
  assert.deepEqual(JSON.parse(result.rows[0].attributes_json), { slayer: true, undead: true });
  assert.equal(JSON.parse(result.rows[0].data_json).max_hit, 8);
  assert.equal(JSON.parse(result.rows[0].data_json).incomplete, true);
});

test('does not preserve a combat level when the incoming cache explicitly marks no combat level', () => {
  const incoming = incomingNpc(415, {
    combat_level: null,
    data_json: JSON.stringify({
      id: 415, name: 'Abyssal demon',
      source: { data: { combatLevel: -1 } },
    }),
  });
  const result = prepareReboxedEnrichmentOverlay({
    dataset: 'npcs',
    incomingRows: [incoming],
    existingRows: [existingNpc(415)],
  });
  assert.equal(result.accepted, true);
  assert.equal(result.rows[0].combat_level, null);
});

test('returns a valid no-op when no canonical rows match, with no insert candidates', () => {
  const result = prepareReboxedEnrichmentOverlay({
    dataset: 'items',
    incomingRows: [incomingItem(5000)],
    existingRows: [],
  });
  assert.equal(result.accepted, true);
  assert.equal(result.status, 'ready_for_review');
  assert.equal(result.matchedCount, 0);
  assert.equal(result.unmatchedCount, 1);
  assert.deepEqual(result.rows, []);
});

test('blocks malformed IDs, duplicate IDs and invalid incoming JSON before producing output', () => {
  const malformed = prepareReboxedEnrichmentOverlay({
    dataset: 'items',
    incomingRows: [incomingItem(2), incomingItem(2)],
    existingRows: [existingItem(2)],
  });
  assert.equal(malformed.accepted, false);
  assert.deepEqual(malformed.rows, []);
  assert.ok(malformed.reasons.some(reason => reason.code === 'incoming_id_duplicate'));

  const invalidJson = prepareReboxedEnrichmentOverlay({
    dataset: 'npcs',
    incomingRows: [incomingNpc(415, { data_json: '{broken' })],
    existingRows: [existingNpc(415)],
  });
  assert.equal(invalidJson.accepted, false);
  assert.deepEqual(invalidJson.rows, []);
});
