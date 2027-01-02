import { canonicalizeReferenceJson } from './reference-snapshot-measure.js';

const TARGETS = Object.freeze({
  items: Object.freeze({
    table: 'osrs_items',
    idColumn: 'item_id',
    preserveWhenIncomingNull: Object.freeze([
      'name', 'examine', 'members', 'tradeable', 'icon', 'value',
      'high_alch', 'ge_limit', 'stackable', 'noted', 'linked_id',
    ]),
  }),
  npcs: Object.freeze({
    table: 'osrs_npcs',
    idColumn: 'npc_id',
    preserveWhenIncomingNull: Object.freeze([
      'name', 'combat_level', 'hitpoints', 'attack_level', 'strength_level',
      'defence_level', 'ranged_level', 'magic_level', 'attributes_json',
    ]),
  }),
});

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const issue = (code, details = {}) => ({ code, ...details });

function parseDataJson(value, field, id, errors) {
  if (value === null) return null;
  if (typeof value !== 'string') {
    errors.push(issue('data_json_invalid', { field, id }));
    return null;
  }
  try {
    const parsed = JSON.parse(value);
    if (!isRecord(parsed)) throw new Error('Expected a JSON object.');
    return parsed;
  } catch {
    errors.push(issue('data_json_invalid', { field, id }));
    return null;
  }
}

function hasExplicitNoCombatLevel(row, incomingData) {
  const sourceData = isRecord(incomingData?.source) && isRecord(incomingData.source.data)
    ? incomingData.source.data
    : null;
  return sourceData?.combatLevel === -1 || sourceData?.combat_level === -1;
}

/**
 * Merge a validated incoming snapshot with existing D1 rows without erasing
 * enrichment that the cache source does not provide.
 *
 * This function is pure: it does not execute SQL or mutate either input.
 * Existing rows absent from the incoming snapshot are counted but never
 * deleted. The caller must obtain existingRows with a read-only D1 query.
 */
export function mergeReferenceImportRows({
  dataset,
  incomingRows,
  existingRows = [],
} = {}) {
  const target = Object.prototype.hasOwnProperty.call(TARGETS, dataset) ? TARGETS[dataset] : null;
  if (!target) {
    return { accepted: false, status: 'blocked', dataset: dataset ?? null, rows: [], reasons: [issue('dataset_unsupported')] };
  }
  if (!Array.isArray(incomingRows) || incomingRows.length === 0) {
    return { accepted: false, status: 'blocked', dataset, table: target.table, rows: [], reasons: [issue('incoming_rows_invalid_or_empty')] };
  }
  if (!Array.isArray(existingRows)) {
    return { accepted: false, status: 'blocked', dataset, table: target.table, rows: [], reasons: [issue('existing_rows_invalid')] };
  }

  const errors = [];
  const existingById = new Map();
  for (let index = 0; index < existingRows.length; index += 1) {
    const row = existingRows[index];
    const id = isRecord(row) ? row[target.idColumn] : null;
    if (!Number.isSafeInteger(id) || id <= 0) {
      errors.push(issue('existing_id_invalid', { index, id }));
      continue;
    }
    if (existingById.has(id)) errors.push(issue('existing_id_duplicate', { index, id }));
    else existingById.set(id, row);
  }

  const seenIncoming = new Set();
  for (let index = 0; index < incomingRows.length; index += 1) {
    const row = incomingRows[index];
    const id = isRecord(row) ? row[target.idColumn] : null;
    if (!Number.isSafeInteger(id) || id <= 0) errors.push(issue('incoming_id_invalid', { index, id }));
    else if (seenIncoming.has(id)) errors.push(issue('incoming_id_duplicate', { index, id }));
    else seenIncoming.add(id);
  }
  if (errors.length) {
    return { accepted: false, status: 'blocked', dataset, table: target.table, rows: [], reasons: errors };
  }

  const preservedFieldCounts = Object.fromEntries(target.preserveWhenIncomingNull.map(field => [field, 0]));
  let preservedJsonKeyCount = 0;
  let insertCount = 0;
  let updateCount = 0;
  const rows = [];

  for (const incoming of incomingRows) {
    const id = incoming[target.idColumn];
    const existing = existingById.get(id);
    if (!existing) {
      insertCount += 1;
      rows.push({ ...incoming });
      continue;
    }

    updateCount += 1;
    const merged = { ...incoming };
    const incomingData = parseDataJson(incoming.data_json, 'incoming', id, errors);
    const existingData = parseDataJson(existing.data_json, 'existing', id, errors);

    const explicitNoCombatLevel = dataset === 'npcs' &&
      hasExplicitNoCombatLevel(incoming, incomingData);
    if (explicitNoCombatLevel) {
      // Cache combatLevel=-1 explicitly means the NPC has no combat level;
      // do not preserve a stale numeric value from an older source.
      merged.combat_level = null;
    }
    for (const field of target.preserveWhenIncomingNull) {
      if (field === 'combat_level' && explicitNoCombatLevel) continue;
      if (incoming[field] === null && existing[field] !== null && existing[field] !== undefined) {
        merged[field] = existing[field];
        preservedFieldCounts[field] += 1;
      }
    }

    if (incomingData && existingData) {
      const mergedData = { ...existingData };
      for (const [key, value] of Object.entries(incomingData)) {
        if (!Object.prototype.hasOwnProperty.call(existingData, key)) {
          mergedData[key] = value;
        } else if (value === null && existingData[key] !== null && existingData[key] !== undefined) {
          preservedJsonKeyCount += 1;
        } else {
          mergedData[key] = value;
        }
      }
      for (const key of Object.keys(existingData)) {
        if (!Object.prototype.hasOwnProperty.call(incomingData, key)) preservedJsonKeyCount += 1;
      }
      merged.data_json = canonicalizeReferenceJson(mergedData);
    } else if (incomingData) {
      merged.data_json = canonicalizeReferenceJson(incomingData);
    } else if (existingData) {
      merged.data_json = canonicalizeReferenceJson(existingData);
    }
    rows.push(merged);
  }

  if (errors.length) {
    return { accepted: false, status: 'blocked', dataset, table: target.table, rows: [], reasons: errors };
  }

  rows.sort((left, right) => left[target.idColumn] - right[target.idColumn]);
  const untouchedExistingCount = existingRows.length - updateCount;
  return {
    accepted: true,
    mergePolicyVersion: 1,
    status: 'ready_for_review',
    dataset,
    table: target.table,
    idColumn: target.idColumn,
    incomingCount: incomingRows.length,
    insertCount,
    updateCount,
    untouchedExistingCount,
    preservedFieldCounts,
    preservedJsonKeyCount,
    rows,
    reasons: [],
  };
}
