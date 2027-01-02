import { canonicalizeReferenceJson } from './reference-snapshot-measure.js';

const DEFAULT_BATCH_SIZE = 100;
const HARD_MAX_BATCH_SIZE = 100;
const DEFAULT_MAX_RECORDS = 50_000;

const TARGETS = Object.freeze({
  items: Object.freeze({
    table: 'osrs_items',
    idColumn: 'item_id',
    columns: Object.freeze([
      'item_id', 'name', 'examine', 'members', 'tradeable', 'icon', 'value',
      'high_alch', 'ge_limit', 'stackable', 'noted', 'linked_id',
      'data_json', 'updated_at',
    ]),
  }),
  npcs: Object.freeze({
    table: 'osrs_npcs',
    idColumn: 'npc_id',
    columns: Object.freeze([
      'npc_id', 'name', 'combat_level', 'hitpoints', 'attack_level',
      'strength_level', 'defence_level', 'ranged_level', 'magic_level',
      'attributes_json', 'data_json', 'updated_at',
    ]),
  }),
});

const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const issue = (code, details = {}) => ({ code, ...details });

function readAliases(record, aliases, field, parse, errors) {
  const present = aliases.filter(alias => own(record, alias));
  if (present.length === 0) return null;

  const parsed = [];
  for (const alias of present) {
    const result = parse(record[alias]);
    if (!result.valid) {
      errors.push(issue('field_invalid', { field, alias }));
      continue;
    }
    parsed.push({ alias, value: result.value });
  }

  if (parsed.length > 1) {
    const first = parsed[0].value;
    if (parsed.some(entry => !Object.is(entry.value, first))) {
      errors.push(issue('field_alias_conflict', {
        field,
        aliases: parsed.map(entry => entry.alias),
      }));
    }
  }

  return parsed.length ? parsed[0].value : null;
}

function parseIdentifier(value) {
  return Number.isSafeInteger(value) && value > 0
    ? { valid: true, value }
    : { valid: false };
}

function parseNonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0
    ? { valid: true, value }
    : { valid: false };
}

function parseOptionalText(value) {
  return value === null || typeof value === 'string'
    ? { valid: true, value }
    : { valid: false };
}

function parseOptionalBoolean(value) {
  if (value === null) return { valid: true, value: null };
  if (value === true || value === 1) return { valid: true, value: 1 };
  if (value === false || value === 0) return { valid: true, value: 0 };
  return { valid: false };
}

function parseJsonColumn(value) {
  if (value === null) return { valid: true, value: null };
  if (!isRecord(value) && !Array.isArray(value) && typeof value !== 'string') {
    return { valid: false };
  }

  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (!isRecord(parsed) && !Array.isArray(parsed)) return { valid: false };
    return { valid: true, value: canonicalizeReferenceJson(parsed) };
  } catch {
    return { valid: false };
  }
}

function getText(record, field, aliases, errors) {
  return readAliases(record, aliases, field, parseOptionalText, errors);
}

function getInteger(record, field, aliases, errors, { required = false } = {}) {
  const value = readAliases(record, aliases, field, parseNonNegativeInteger, errors);
  if (required && value === null) errors.push(issue('field_required', { field }));
  return value;
}

function getCombatLevel(record, errors) {
  // The cache uses -1 to mean that this NPC has no combat level.
  // Store that as SQL NULL while retaining the original -1 in data_json.
  const value = readAliases(
    record,
    ['combat_level', 'combatLevel'],
    'combat_level',
    candidate => candidate === -1
      ? { valid: true, value: null }
      : parseNonNegativeInteger(candidate),
    errors,
  );
  return value;
}

function getBoolean(record, field, aliases, errors) {
  return readAliases(record, aliases, field, parseOptionalBoolean, errors);
}

function normalizeItem(record, updatedAt) {
  const errors = [];
  const id = readAliases(record, ['id', 'item_id'], 'item_id', parseIdentifier, errors);
  if (id === null) errors.push(issue('field_required', { field: 'item_id' }));

  let dataJson = null;
  try {
    dataJson = canonicalizeReferenceJson(record);
  } catch {
    errors.push(issue('record_not_canonical_json'));
  }

  const row = {
    item_id: id,
    name: getText(record, 'name', ['name'], errors),
    examine: getText(record, 'examine', ['examine'], errors),
    members: getBoolean(record, 'members', ['members'], errors),
    tradeable: getBoolean(record, 'tradeable', ['tradeable'], errors),
    icon: getText(record, 'icon', ['icon'], errors),
    value: getInteger(record, 'value', ['value', 'cost'], errors),
    high_alch: getInteger(record, 'high_alch', ['high_alch', 'highAlch', 'highalch'], errors),
    ge_limit: getInteger(record, 'ge_limit', ['ge_limit', 'geLimit', 'buy_limit'], errors),
    stackable: getBoolean(record, 'stackable', ['stackable'], errors),
    noted: getBoolean(record, 'noted', ['noted'], errors) ??
      (record.kind === 'noted'
        ? 1
        : ['item', 'placeholder', 'stack_variant', 'unnamed'].includes(record.kind)
          ? 0
          : null),
    // Do not collapse linked_id_item / linked_id_noted / placeholder IDs into
    // one ambiguous relationship. Preserve all source relationships in data_json.
    linked_id: getInteger(record, 'linked_id', ['linked_id'], errors),
    data_json: dataJson,
    updated_at: updatedAt,
  };

  return { row, errors };
}

function normalizeNpc(record, updatedAt) {
  const errors = [];
  const id = readAliases(record, ['id', 'npc_id'], 'npc_id', parseIdentifier, errors);
  if (id === null) errors.push(issue('field_required', { field: 'npc_id' }));

  let attributesJson = null;
  if (own(record, 'attributes')) {
    const attributes = parseJsonColumn(record.attributes);
    if (!attributes.valid) {
      errors.push(issue('field_invalid', { field: 'attributes' }));
    } else {
      attributesJson = attributes.value;
    }
  } else if (own(record, 'attributes_json')) {
    const attributes = parseJsonColumn(record.attributes_json);
    if (!attributes.valid) {
      errors.push(issue('field_invalid', { field: 'attributes_json' }));
    } else {
      attributesJson = attributes.value;
    }
  }

  let dataJson = null;
  try {
    dataJson = canonicalizeReferenceJson(record);
  } catch {
    errors.push(issue('record_not_canonical_json'));
  }

  const row = {
    npc_id: id,
    name: getText(record, 'name', ['name'], errors),
    combat_level: getCombatLevel(record, errors),
    hitpoints: getInteger(record, 'hitpoints', ['hitpoints', 'hitPoints'], errors),
    attack_level: getInteger(record, 'attack_level', ['attack_level', 'attackLevel', 'attack'], errors),
    strength_level: getInteger(record, 'strength_level', ['strength_level', 'strengthLevel', 'strength'], errors),
    defence_level: getInteger(record, 'defence_level', ['defence_level', 'defenceLevel', 'defence'], errors),
    ranged_level: getInteger(record, 'ranged_level', ['ranged_level', 'rangedLevel', 'ranged'], errors),
    magic_level: getInteger(record, 'magic_level', ['magic_level', 'magicLevel', 'magic'], errors),
    attributes_json: attributesJson,
    data_json: dataJson,
    updated_at: updatedAt,
  };

  return { row, errors };
}

function getSchemaColumns(schemaColumns, table) {
  if (!isRecord(schemaColumns) || !own(schemaColumns, table)) {
    return { valid: false, columns: [] };
  }
  const raw = schemaColumns[table];
  if (!Array.isArray(raw)) return { valid: false, columns: [] };

  const columns = raw.map(entry => {
    if (typeof entry === 'string') return entry;
    if (isRecord(entry) && typeof entry.name === 'string') return entry.name;
    return null;
  });
  if (columns.some(column => typeof column !== 'string' || column.length === 0)) {
    return { valid: false, columns: [] };
  }
  if (new Set(columns).size !== columns.length) {
    return { valid: false, columns: [] };
  }
  return { valid: true, columns };
}

function compareSchema(schemaColumns, target) {
  const actual = getSchemaColumns(schemaColumns, target.table);
  if (!actual.valid) return { valid: false, reason: 'schema_columns_invalid' };

  const expectedSet = new Set(target.columns);
  const actualSet = new Set(actual.columns);
  const missing = target.columns.filter(column => !actualSet.has(column));
  const extra = actual.columns.filter(column => !expectedSet.has(column));
  if (missing.length || extra.length) {
    return {
      valid: false,
      reason: 'schema_mismatch',
      missingColumns: missing,
      extraColumns: extra,
    };
  }
  return { valid: true };
}

function chunkRows(rows, size) {
  const chunks = [];
  for (let index = 0; index < rows.length; index += size) {
    chunks.push(rows.slice(index, index + size));
  }
  return chunks;
}

/**
 * Build a fail-closed, write-free import plan for the existing osrs_items or
 * osrs_npcs schema. The caller must provide table columns read from the target
 * D1 binding. This function never executes SQL or performs database writes.
 *
 * All records must validate; a single invalid or duplicate ID blocks the
 * whole plan and returns no importable rows/chunks.
 */
export function createReferenceImportPlan({
  dataset,
  records,
  schemaColumns,
  updatedAt,
  batchSize = DEFAULT_BATCH_SIZE,
  maxRecords = DEFAULT_MAX_RECORDS,
} = {}) {
  const target = Object.prototype.hasOwnProperty.call(TARGETS, dataset)
    ? TARGETS[dataset]
    : null;
  if (!target) {
    return {
      accepted: false,
      status: 'blocked',
      dataset: dataset ?? null,
      table: null,
      columns: [],
      recordCount: 0,
      rows: [],
      chunks: [],
      reasons: [issue('dataset_unsupported')],
    };
  }

  const reasons = [];
  if (!Array.isArray(records)) reasons.push(issue('records_invalid'));
  if (!Number.isSafeInteger(updatedAt) || updatedAt <= 0) {
    reasons.push(issue('updated_at_invalid'));
  }
  if (!Number.isSafeInteger(batchSize) || batchSize <= 0 || batchSize > HARD_MAX_BATCH_SIZE) {
    reasons.push(issue('batch_size_invalid', { maximum: HARD_MAX_BATCH_SIZE }));
  }
  if (!Number.isSafeInteger(maxRecords) || maxRecords <= 0 || maxRecords > 100_000) {
    reasons.push(issue('max_records_invalid', { maximum: 100_000 }));
  }

  const schema = compareSchema(schemaColumns, target);
  if (!schema.valid) reasons.push(issue(schema.reason, {
    table: target.table,
    missingColumns: schema.missingColumns || [],
    extraColumns: schema.extraColumns || [],
  }));

  if (!Array.isArray(records)) {
    return {
      accepted: false,
      status: 'blocked',
      dataset,
      table: target.table,
      columns: [...target.columns],
      recordCount: 0,
      rows: [],
      chunks: [],
      reasons,
    };
  }

  if (records.length === 0) reasons.push(issue('records_empty'));
  if (Number.isSafeInteger(maxRecords) && records.length > maxRecords) {
    reasons.push(issue('record_limit_exceeded', {
      recordCount: records.length,
      maxRecords,
    }));
  }

  const normalize = dataset === 'items' ? normalizeItem : normalizeNpc;
  const rows = [];
  const seenIds = new Set();

  records.forEach((record, index) => {
    if (!isRecord(record)) {
      reasons.push(issue('record_invalid', { index }));
      return;
    }

    const normalized = normalize(record, updatedAt);
    for (const error of normalized.errors) {
      reasons.push({ ...error, index });
    }

    const id = normalized.row[target.idColumn];
    if (Number.isSafeInteger(id)) {
      if (seenIds.has(id)) {
        reasons.push(issue('record_id_duplicate', {
          index,
          id,
          idColumn: target.idColumn,
        }));
      } else {
        seenIds.add(id);
      }
    }

    if (normalized.errors.length === 0) rows.push(normalized.row);
  });

  if (reasons.length > 0) {
    return {
      accepted: false,
      status: 'blocked',
      dataset,
      table: target.table,
      columns: [...target.columns],
      recordCount: records.length,
      rows: [],
      chunks: [],
      reasons,
    };
  }

  rows.sort((left, right) => left[target.idColumn] - right[target.idColumn]);

  return {
    accepted: true,
    status: 'ready_for_review',
    dataset,
    table: target.table,
    columns: [...target.columns],
    recordCount: rows.length,
    updatedAt,
    batchSize,
    batchCount: Math.ceil(rows.length / batchSize),
    rows,
    chunks: chunkRows(rows, batchSize),
    reasons: [],
  };
}

export const referenceImportTargets = Object.freeze({
  items: Object.freeze({ table: TARGETS.items.table, columns: TARGETS.items.columns }),
  npcs: Object.freeze({ table: TARGETS.npcs.table, columns: TARGETS.npcs.columns }),
});
