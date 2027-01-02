import { canonicalizeReferenceJson } from './reference-snapshot-measure.js';

const ITEM_KINDS = new Set(['item', 'noted', 'placeholder', 'stack_variant', 'unnamed']);
const NPC_KINDS = new Set(['npc', 'shell', 'unnamed']);

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isPositiveId = value => Number.isSafeInteger(value) && value > 0;
const issue = (code, details = {}) => ({ code, ...details });

function blocked(reasons) {
  return {
    accepted: false,
    status: 'blocked',
    items: [],
    npcs: [],
    itemCount: 0,
    npcCount: 0,
    reasons,
  };
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalRelationships(relationships) {
  return relationships
    .slice()
    .sort((left, right) =>
      compareText(left.relation, right.relation) ||
      left.id - right.id ||
      compareText(canonicalizeReferenceJson(left), canonicalizeReferenceJson(right))
    );
}

/**
 * Adapt the entity/relation arrays emitted by osrs-api's cache decoder into
 * records accepted by reference-import-plan.js.
 *
 * The adapter intentionally retains the original nested data, entity kind
 * and typed relationships. It does not collapse noted/placeholder/transform
 * links into the legacy singular linked_id column.
 */
export function adaptOpenRs2EntitiesForReferenceImport({ entities, relations } = {}) {
  const reasons = [];
  if (!Array.isArray(entities)) reasons.push(issue('entities_invalid'));
  if (!Array.isArray(relations)) reasons.push(issue('relations_invalid'));
  if (!Array.isArray(entities) || !Array.isArray(relations)) return blocked(reasons);

  const sourceEntities = new Map();
  const itemEntities = [];
  const npcEntities = [];
  const excludedSentinelEntities = { items: 0, npcs: 0 };
  let excludedSentinelRelations = 0;

  entities.forEach((entity, index) => {
    if (!isRecord(entity)) {
      reasons.push(issue('entity_invalid', { index }));
      return;
    }

    if (entity.type !== 'item' && entity.type !== 'npc') return;

    if (entity.id === 0) {
      excludedSentinelEntities[entity.type === 'item' ? 'items' : 'npcs'] += 1;
      return;
    }
    if (!isPositiveId(entity.id)) {
      reasons.push(issue('entity_id_invalid', { index, type: entity.type, id: entity.id }));
      return;
    }
    if (entity.name !== null && typeof entity.name !== 'string') {
      reasons.push(issue('entity_name_invalid', { index, type: entity.type, id: entity.id }));
      return;
    }
    if (typeof entity.kind !== 'string' ||
        !(entity.type === 'item' ? ITEM_KINDS : NPC_KINDS).has(entity.kind)) {
      reasons.push(issue('entity_kind_invalid', { index, type: entity.type, id: entity.id }));
      return;
    }
    if (!isRecord(entity.data)) {
      reasons.push(issue('entity_data_invalid', { index, type: entity.type, id: entity.id }));
      return;
    }

    const key = entity.type + ':' + entity.id;
    if (sourceEntities.has(key)) {
      reasons.push(issue('entity_id_duplicate', { index, type: entity.type, id: entity.id }));
      return;
    }

    const entry = {
      type: entity.type,
      id: entity.id,
      name: entity.name,
      kind: entity.kind,
      data: entity.data,
      relationships: [],
    };
    sourceEntities.set(key, entry);
    if (entity.type === 'item') itemEntities.push(entry);
    else npcEntities.push(entry);
  });

  relations.forEach((relation, index) => {
    if (!isRecord(relation)) {
      reasons.push(issue('relation_invalid', { index }));
      return;
    }
    if (relation.type !== 'item' && relation.type !== 'npc') return;

    if (relation.from === 0 || relation.to === 0) {
      excludedSentinelRelations += 1;
      return;
    }
    if (!isPositiveId(relation.from) || !isPositiveId(relation.to) ||
        typeof relation.relation !== 'string' || relation.relation.trim().length === 0) {
      reasons.push(issue('relation_fields_invalid', { index }));
      return;
    }
    if (relation.condition !== undefined && !isRecord(relation.condition)) {
      reasons.push(issue('relation_condition_invalid', { index }));
      return;
    }

    const source = sourceEntities.get(relation.type + ':' + relation.from);
    if (!source) {
      reasons.push(issue('relation_source_missing', {
        index,
        type: relation.type,
        from: relation.from,
      }));
      return;
    }
    if (!sourceEntities.has(relation.type + ':' + relation.to)) {
      reasons.push(issue('relation_target_missing', {
        index,
        type: relation.type,
        to: relation.to,
      }));
      return;
    }

    const normalized = relation.condition === undefined
      ? { relation: relation.relation, id: relation.to }
      : { relation: relation.relation, id: relation.to, condition: relation.condition };

    try {
      canonicalizeReferenceJson(normalized);
    } catch {
      reasons.push(issue('relation_not_canonical_json', { index }));
      return;
    }
    source.relationships.push(normalized);
  });

  for (const entity of [...itemEntities, ...npcEntities]) {
    entity.relationships = canonicalRelationships(entity.relationships);
  }

  if (reasons.length > 0) return blocked(reasons);

  const adapt = entry => ({
    ...entry.data,
    id: entry.id,
    name: entry.name,
    kind: entry.kind,
    source: {
      type: entry.type,
      id: entry.id,
      name: entry.name,
      kind: entry.kind,
      data: entry.data,
      relationships: entry.relationships,
    },
    relationships: entry.relationships,
  });

  const items = itemEntities.map(adapt).sort((left, right) => left.id - right.id);
  const npcs = npcEntities.map(adapt).sort((left, right) => left.id - right.id);

  const relationshipCount = [...itemEntities, ...npcEntities]
    .reduce((total, entity) => total + entity.relationships.length, 0);

  return {
    accepted: true,
    status: 'ready_for_preflight',
    items,
    npcs,
    itemCount: items.length,
    npcCount: npcs.length,
    relationshipCount,
    excludedSentinelEntities,
    excludedSentinelRelations,
    reasons: [],
  };
}
