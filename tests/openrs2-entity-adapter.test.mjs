import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptOpenRs2EntitiesForReferenceImport } from '../src/openrs2-entity-adapter.js';
import { createReferenceImportPlan, referenceImportTargets } from '../src/reference-import-plan.js';

const entities = () => [
  {
    type: 'item',
    id: 4151,
    name: 'Abyssal whip',
    kind: 'item',
    data: {
      internalName: 'abyssal_whip',
      examine: 'A weapon from the Abyss.',
      members: true,
      tradeable: true,
      grandExchangeable: true,
      stackable: false,
      cost: 120001,
      weight: 453,
      inventoryOptions: [null, 'Wield', null, null, 'Drop'],
      category: 0,
      params: { 10: 82, 14: 4 },
    },
  },
  {
    type: 'item',
    id: 4152,
    name: 'Abyssal whip',
    kind: 'noted',
    data: {
      internalName: 'abyssal_whip_note',
      examine: 'A banknote for an abyssal whip.',
      members: true,
      tradeable: true,
      grandExchangeable: true,
      stackable: true,
      cost: 120001,
    },
  },
  {
    type: 'item',
    id: 14032,
    name: 'Abyssal whip',
    kind: 'placeholder',
    data: {
      internalName: 'abyssal_whip_placeholder',
      stackable: false,
      tradeable: false,
      grandExchangeable: false,
    },
  },
  {
    type: 'npc',
    id: 100,
    name: null,
    kind: 'shell',
    data: {
      internalName: 'abyssal_demon_shell',
      size: 1,
    },
  },
  {
    type: 'npc',
    id: 415,
    name: 'Abyssal demon',
    kind: 'npc',
    data: {
      internalName: 'abyssal_demon',
      size: 1,
      combatLevel: 124,
      hitpoints: 150,
      attack: 97,
      strength: 67,
      defence: 135,
      ranged: 1,
      magic: 1,
      options: [null, 'Attack', null, null, null],
      category: 0,
      minimapVisible: true,
      params: { 10: 82 },
    },
  },
  {
    type: 'object',
    id: 100,
    name: 'Door',
    kind: 'object',
    data: { width: 1 },
  },
];

const relations = () => [
  { type: 'item', from: 4151, relation: 'noted_form', to: 4152 },
  { type: 'item', from: 4151, relation: 'placeholder', to: 14032 },
  { type: 'npc', from: 415, relation: 'transforms_from', to: 100, condition: { varbit: 7, value: 1 } },
  { type: 'object', from: 100, relation: 'transforms_to', to: 101 },
];

test('adapts cache-derived item and NPC entities into deterministic reference records', () => {
  const result = adaptOpenRs2EntitiesForReferenceImport({
    entities: entities(),
    relations: relations(),
  });
  assert.equal(result.accepted, true);
  assert.equal(result.status, 'ready_for_preflight');
  assert.equal(result.itemCount, 3);
  assert.equal(result.npcCount, 2);
  assert.deepEqual(result.items.map(row => row.id), [4151, 4152, 14032]);
  assert.equal(result.items[0].cost, 120001);
  const demon = result.npcs.find(row => row.id === 415);
  assert.equal(demon.combatLevel, 124);
  assert.equal(demon.attack, 97);
});

test('preserves source kind, original nested data and typed relationships', () => {
  const result = adaptOpenRs2EntitiesForReferenceImport({
    entities: entities(),
    relations: relations(),
  });
  const base = result.items[0];
  assert.equal(base.kind, 'item');
  assert.equal(base.internalName, 'abyssal_whip');
  assert.deepEqual(base.source.data.params, { 10: 82, 14: 4 });
  assert.deepEqual(base.relationships, [
    { relation: 'noted_form', id: 4152 },
    { relation: 'placeholder', id: 14032 },
  ]);
  const demon = result.npcs.find(row => row.id === 415);
  assert.deepEqual(demon.relationships, [
    { relation: 'transforms_from', id: 100, condition: { varbit: 7, value: 1 } },
  ]);
});

test('feeds adapted cache entities into the existing D1 item import preflight', () => {
  const adapted = adaptOpenRs2EntitiesForReferenceImport({
    entities: entities(),
    relations: relations(),
  });
  const plan = createReferenceImportPlan({
    dataset: 'items',
    records: adapted.items,
    schemaColumns: { osrs_items: [...referenceImportTargets.items.columns] },
    updatedAt: 1_798_819_200_000,
  });
  assert.equal(plan.accepted, true);
  assert.deepEqual(plan.rows.map(row => row.item_id), [4151, 4152, 14032]);
  assert.equal(plan.rows[0].value, 120001);
  assert.equal(plan.rows[0].noted, 0);
  assert.equal(plan.rows[1].noted, 1);
  assert.equal(plan.rows[0].linked_id, null);
  assert.equal(plan.rows[2].noted, 0);
  assert.deepEqual(JSON.parse(plan.rows[0].data_json).relationships, [
    { relation: 'noted_form', id: 4152 },
    { relation: 'placeholder', id: 14032 },
  ]);
});

test('maps cache NPC combat fields into the existing osrs_npcs columns', () => {
  const adapted = adaptOpenRs2EntitiesForReferenceImport({
    entities: entities(),
    relations: relations(),
  });
  const plan = createReferenceImportPlan({
    dataset: 'npcs',
    records: adapted.npcs,
    schemaColumns: { osrs_npcs: [...referenceImportTargets.npcs.columns] },
    updatedAt: 1_798_819_200_000,
  });
  assert.equal(plan.accepted, true);
  const row = plan.rows.find(record => record.npc_id === 415);
  assert.equal(row.combat_level, 124);
  assert.equal(row.hitpoints, 150);
  assert.equal(row.attack_level, 97);
  assert.equal(row.strength_level, 67);
  assert.equal(row.defence_level, 135);
  assert.equal(row.ranged_level, 1);
  assert.equal(row.magic_level, 1);
});

test('does not invent Wiki-only item facts absent from the cache entity', () => {
  const adapted = adaptOpenRs2EntitiesForReferenceImport({
    entities: entities(),
    relations: relations(),
  });
  const plan = createReferenceImportPlan({
    dataset: 'items',
    records: [adapted.items[0]],
    schemaColumns: { osrs_items: [...referenceImportTargets.items.columns] },
    updatedAt: 1_798_819_200_000,
  });
  assert.equal(plan.accepted, true);
  assert.equal(plan.rows[0].high_alch, null);
  assert.equal(plan.rows[0].ge_limit, null);
  assert.equal(plan.rows[0].icon, null);
});

test('blocks malformed entities, bad relationships and duplicate IDs as a whole', () => {
  const malformed = adaptOpenRs2EntitiesForReferenceImport({
    entities: [...entities(), { type: 'item', id: 10, name: 'Bad', kind: 'item' }],
    relations: relations(),
  });
  assert.equal(malformed.accepted, false);
  assert.deepEqual(malformed.items, []);
  assert.deepEqual(malformed.npcs, []);
  assert.ok(malformed.reasons.some(reason => reason.code === 'entity_data_invalid'));

  const missingSource = adaptOpenRs2EntitiesForReferenceImport({
    entities: entities(),
    relations: [{ type: 'item', from: 999, relation: 'noted_form', to: 4152 }],
  });
  assert.equal(missingSource.accepted, false);
  assert.ok(missingSource.reasons.some(reason => reason.code === 'relation_source_missing'));

  const duplicate = adaptOpenRs2EntitiesForReferenceImport({
    entities: [...entities(), entities()[0]],
    relations: [],
  });
  assert.equal(duplicate.accepted, false);
  assert.ok(duplicate.reasons.some(reason => reason.code === 'entity_id_duplicate'));
});

test('ignores object entities and relations without dropping item/NPC completeness', () => {
  const result = adaptOpenRs2EntitiesForReferenceImport({
    entities: entities(),
    relations: relations(),
  });
  assert.equal(result.accepted, true);
  assert.equal(result.itemCount, 3);
  assert.equal(result.npcCount, 2);
});

test('blocks relationships whose target entity is absent from the decoded snapshot', () => {
  const result = adaptOpenRs2EntitiesForReferenceImport({
    entities: entities(),
    relations: [{ type: 'item', from: 4151, relation: 'noted_form', to: 999999 }],
  });
  assert.equal(result.accepted, false);
  assert.ok(result.reasons.some(reason => reason.code === 'relation_target_missing'));
});

test('keeps entity identity fields authoritative over unexpected nested data keys', () => {
  const source = entities();
  source[0].data.id = 999;
  source[0].data.name = 'Incorrect name';
  source[0].data.kind = 'noted';
  const result = adaptOpenRs2EntitiesForReferenceImport({
    entities: source,
    relations: [],
  });
  assert.equal(result.accepted, true);
  assert.equal(result.items[0].id, 4151);
  assert.equal(result.items[0].name, 'Abyssal whip');
  assert.equal(result.items[0].kind, 'item');
});

test('excludes ID-zero cache sentinels and their relationships explicitly', () => {
  const sourceEntities = [
    ...entities(),
    { type: 'item', id: 0, name: null, kind: 'unnamed', data: {} },
    { type: 'npc', id: 0, name: null, kind: 'unnamed', data: {} },
  ];
  const sourceRelations = [
    ...relations(),
    { type: 'item', from: 4151, relation: 'placeholder', to: 0 },
    { type: 'npc', from: 0, relation: 'transforms_to', to: 415 },
  ];
  const result = adaptOpenRs2EntitiesForReferenceImport({
    entities: sourceEntities,
    relations: sourceRelations,
  });
  assert.equal(result.accepted, true);
  assert.deepEqual(result.excludedSentinelEntities, { items: 1, npcs: 1 });
  assert.equal(result.excludedSentinelRelations, 2);
  assert.ok(result.items.every(row => row.id > 0));
  assert.ok(result.npcs.every(row => row.id > 0));
});

test('rejects non-array cache decoder outputs', () => {
  const result = adaptOpenRs2EntitiesForReferenceImport({ entities: null, relations: [] });
  assert.equal(result.accepted, false);
  assert.ok(result.reasons.some(reason => reason.code === 'entities_invalid'));
});
