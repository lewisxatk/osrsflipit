import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptReboxedReferenceExports } from '../src/reboxed-reference-adapter.js';

const item = (id, overrides = {}) => ({
  id,
  name: 'Test item ' + id,
  last_updated: '2026-12-19',
  incomplete: false,
  members: true,
  tradeable: true,
  stackable: false,
  noted: false,
  cost: 100,
  high_alch: 60,
  buy_limit: 1000,
  icon: 'A'.repeat(256),
  equipment: { attack_slash: 82, melee_strength: 82 },
  weapon: { attack_speed: 4 },
  ...overrides,
});
const monster = (id, overrides = {}) => ({
  id,
  name: 'Test NPC ' + id,
  last_updated: '2027-01-01',
  incomplete: false,
  combat_level: 100,
  hitpoints: 100,
  attack_level: 90,
  strength_level: 90,
  defence_level: 80,
  ranged_level: 1,
  magic_level: 1,
  attributes: ['undead'],
  ...overrides,
});
const provenance = {
  itemCommit: 'c8fe4879a7822448e7d9c187ff62311359413231',
  itemCommitDate: '2026-12-19',
  monsterCommit: '92ab427c3fbdc5ab03125d37ab8c1c00c3979245',
  monsterCommitDate: '2027-01-01',
};

test('adapts keyed item/NPC JSON exports into schema-compatible source records', () => {
  const result = adaptReboxedReferenceExports({
    items: { '2': item(2), '4151': item(4151) },
    monsters: { '415': monster(415) },
    ...provenance,
  });
  assert.equal(result.accepted, true);
  assert.deepEqual(result.items.map(row => row.id), [2, 4151]);
  assert.equal(result.items[0].icon, undefined);
  assert.equal(result.items[0].cost, 100);
  assert.equal(result.items[0].buy_limit, 1000);
  assert.equal(result.items[0].equipment.attack_slash, 82);
  assert.deepEqual(result.npcs[0].attributes, ['undead']);
  assert.equal(result.metadata.items.recordCount, 2);
  assert.equal(result.metadata.npcs.recordCount, 1);
  assert.equal(result.metadata.items.completeCount, 2);
  assert.equal(result.metadata.items.incompletePercentage, 0);
  assert.equal(result.metadata.items.strippedBase64Icons, 2);
  assert.equal(result.metadata.rawDataPublished, false);
});

test('excludes ID-zero rows because the target D1 schema requires positive IDs', () => {
  const result = adaptReboxedReferenceExports({
    items: { '0': item(0), '2': item(2) },
    monsters: { '0': monster(0), '415': monster(415) },
    ...provenance,
  });
  assert.equal(result.accepted, true);
  assert.deepEqual(result.items.map(row => row.id), [2]);
  assert.deepEqual(result.npcs.map(row => row.id), [415]);
  assert.equal(result.metadata.items.excludedIdZero, 1);
  assert.equal(result.metadata.npcs.excludedIdZero, 1);
});

test('does not allow incomplete upstream rows to overwrite enriched fields', () => {
  const result = adaptReboxedReferenceExports({
    items: { '2': item(2, { incomplete: true }) },
    monsters: { '415': monster(415, { incomplete: true }) },
    ...provenance,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.items[0].name, 'Test item 2');
  assert.equal(result.items[0].cost, undefined);
  assert.equal(result.items[0].high_alch, undefined);
  assert.equal(result.items[0].buy_limit, undefined);
  assert.equal(result.npcs[0].name, 'Test NPC 415');
  assert.equal(result.npcs[0].combat_level, undefined);
  assert.equal(result.npcs[0].hitpoints, undefined);
  assert.equal(result.npcs[0].attributes, undefined);
  assert.equal(result.metadata.items.incompleteCount, 1);
  assert.equal(result.metadata.items.completeCount, 0);
  assert.equal(result.metadata.items.incompletePercentage, 100);
  assert.equal(result.metadata.npcs.incompleteCount, 1);
  assert.equal(result.metadata.npcs.completeCount, 0);
  assert.equal(result.metadata.npcs.incompletePercentage, 100);
});

test('treats explicit null high-alch and GE-limit values as unknown rather than invalid', () => {
  const result = adaptReboxedReferenceExports({
    items: {
      '2': item(2, { high_alch: null, highalch: null, buy_limit: null, cost: null }),
    },
    monsters: { '415': monster(415) },
    ...provenance,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.items[0].high_alch, undefined);
  assert.equal(result.items[0].highalch, undefined);
  assert.equal(result.items[0].buy_limit, undefined);
  assert.equal(result.items[0].cost, undefined);
});

test('rejects key/record ID mismatches and malformed keyed exports', () => {
  const mismatch = adaptReboxedReferenceExports({
    items: { '2': item(3) },
    monsters: { '415': monster(415) },
    ...provenance,
  });
  assert.equal(mismatch.accepted, false);
  assert.ok(mismatch.reasons.some(reason => reason.code === 'export_id_mismatch'));
  assert.deepEqual(mismatch.items, []);

  const malformed = adaptReboxedReferenceExports({
    items: [],
    monsters: { '415': monster(415) },
    ...provenance,
  });
  assert.equal(malformed.accepted, false);
  assert.ok(malformed.reasons.some(reason => reason.code === 'export_not_object'));
});

test('requires immutable source commit provenance and valid dates', () => {
  const result = adaptReboxedReferenceExports({
    items: { '2': item(2) },
    monsters: { '415': monster(415) },
    ...provenance,
    monsterCommitDate: '2027-02-30',
  });
  assert.equal(result.accepted, false);
  assert.ok(result.reasons.some(reason => reason.code === 'source_commit_date_invalid'));
});

test('reports per-record source date coverage without treating unchanged records as stale', () => {
  const result = adaptReboxedReferenceExports({
    items: {
      '2': item(2, { last_updated: '2021-08-05' }),
      '3': item(3, { last_updated: '2026-12-19' }),
      '4': item(4, { last_updated: null }),
    },
    monsters: { '415': monster(415) },
    ...provenance,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.metadata.items.recordsWithUpdatedDate, 2);
  assert.equal(result.metadata.items.recordsWithoutValidUpdatedDate, 1);
  assert.equal(result.metadata.items.oldestRecordUpdatedAt, '2021-08-05');
  assert.equal(result.metadata.items.newestRecordUpdatedAt, '2026-12-19');
});
