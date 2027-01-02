const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const issue = (code, details = {}) => ({ code, ...details });
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const ITEM_NULLABLE_NUMERIC_ALIASES = [
  'value', 'cost', 'high_alch', 'highalch', 'buy_limit', 'ge_limit',
];

function omitUnknownNumericAliases(record) {
  for (const field of ITEM_NULLABLE_NUMERIC_ALIASES) {
    if (own(record, field) && record[field] === null) delete record[field];
  }
}

const ITEM_FIELDS_TO_OMIT_WHEN_INCOMPLETE = [
  'examine', 'members', 'tradeable', 'tradeable_on_ge', 'stackable',
  'stacked', 'noted', 'noteable', 'linked_id_item', 'linked_id_noted',
  'linked_id_placeholder', 'placeholder', 'equipable', 'equipable_by_player',
  'equipable_weapon', 'cost', 'value', 'lowalch', 'highalch', 'high_alch',
  'buy_limit', 'weight', 'equipment', 'weapon',
];

const NPC_FIELDS_TO_OMIT_WHEN_INCOMPLETE = [
  'combat_level', 'hitpoints', 'max_hit', 'attack_type', 'attack_speed',
  'aggressive', 'poisonous', 'venomous', 'immune_poison', 'immune_venom',
  'attributes', 'category', 'slayer_monster', 'slayer_level', 'slayer_xp',
  'slayer_masters', 'attack_level', 'strength_level', 'defence_level',
  'ranged_level', 'magic_level', 'attack_bonus', 'strength_bonus',
  'attack_magic', 'magic_bonus', 'attack_ranged', 'ranged_bonus',
  'defence_stab', 'defence_slash', 'defence_crush', 'defence_magic',
  'elemental_weakness_type', 'elemental_weakness_percent',
  'defence_ranged_light', 'defence_ranged_standard', 'defence_ranged_heavy',
];

function inspectUpdatedDates(records) {
  const dates = [];
  let missingOrInvalid = 0;
  for (const record of records) {
    const value = record.last_updated;
    if (typeof value !== 'string' || !ISO_DAY.test(value)) {
      missingOrInvalid += 1;
      continue;
    }
    const time = Date.parse(value + 'T00:00:00.000Z');
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) {
      missingOrInvalid += 1;
      continue;
    }
    dates.push(value);
  }
  dates.sort();
  return {
    recordsWithUpdatedDate: dates.length,
    recordsWithoutValidUpdatedDate: missingOrInvalid,
    oldestRecordUpdatedAt: dates[0] ?? null,
    newestRecordUpdatedAt: dates.at(-1) ?? null,
  };
}

function adaptKeyedExport(exportData, dataset) {
  if (!isRecord(exportData)) {
    return { accepted: false, records: [], metadata: null, reasons: [issue('export_not_object', { dataset })] };
  }

  const records = [];
  const seenIds = new Set();
  let excludedIdZero = 0;
  let incompleteCount = 0;
  let strippedBase64Icons = 0;
  const reasons = [];

  for (const [key, raw] of Object.entries(exportData)) {
    if (!/^(0|[1-9]\d*)$/.test(key)) {
      reasons.push(issue('export_key_not_numeric_id', { dataset, key }));
      continue;
    }
    if (!isRecord(raw)) {
      reasons.push(issue('export_record_invalid', { dataset, key }));
      continue;
    }
    const keyId = Number(key);
    if (!Number.isSafeInteger(keyId) || !Number.isSafeInteger(raw.id) || keyId !== raw.id) {
      reasons.push(issue('export_id_mismatch', { dataset, key, recordId: raw.id ?? null }));
      continue;
    }
    if (seenIds.has(keyId)) {
      reasons.push(issue('export_id_duplicate', { dataset, id: keyId }));
      continue;
    }
    seenIds.add(keyId);
    if (keyId === 0) {
      excludedIdZero += 1;
      continue;
    }

    const record = { ...raw };
    if (record.incomplete === true) incompleteCount += 1;

    if (dataset === 'items') {
      // Reboxed embeds base64 PNG data inside every item export. Keep the
      // existing D1 icon string when merging; do not copy large image blobs
      // into D1's row or data_json.
      if (typeof record.icon === 'string' && record.icon.length > 128) {
        strippedBase64Icons += 1;
      }
      delete record.icon;
      // Reboxed uses explicit JSON null for unknown alchemy/GE values. The
      // canonical planner treats a present null numeric alias as malformed;
      // omit only those explicit unknowns so the merge layer preserves D1.
      omitUnknownNumericAliases(record);
      if (record.incomplete === true) {
        for (const field of ITEM_FIELDS_TO_OMIT_WHEN_INCOMPLETE) delete record[field];
      }
    } else if (record.incomplete === true) {
      for (const field of NPC_FIELDS_TO_OMIT_WHEN_INCOMPLETE) delete record[field];
    }

    records.push(record);
  }

  if (reasons.length > 0) {
    return { accepted: false, records: [], metadata: null, reasons };
  }

  records.sort((left, right) => left.id - right.id);
  const dateMetadata = inspectUpdatedDates(records);
  return {
    accepted: records.length > 0,
    records,
    metadata: {
      dataset,
      recordCount: records.length,
      excludedIdZero,
      incompleteCount,
      completeCount: records.length - incompleteCount,
      incompletePercentage: Number((incompleteCount / records.length * 100).toFixed(2)),
      strippedBase64Icons,
      ...dateMetadata,
    },
    reasons: records.length > 0 ? [] : [issue('export_has_no_importable_records', { dataset })],
  };
}

/**
 * Adapt the maintained RSPSApp/osrsreboxed-db keyed static exports into the
 * source-record shapes already accepted by the fail-closed reference importer.
 *
 * This is a read-only adapter. It does not fetch, write, or publish data.
 * The caller supplies immutable commit SHAs and their commit dates as source
 * provenance; commit dates do not replace per-record last_updated metadata.
 */
export function adaptReboxedReferenceExports({
  items,
  monsters,
  itemCommit,
  itemCommitDate,
  monsterCommit,
  monsterCommitDate,
} = {}) {
  const provenance = [];
  for (const [field, value] of [
    ['itemCommit', itemCommit],
    ['monsterCommit', monsterCommit],
  ]) {
    if (typeof value !== 'string' || !/^[a-f0-9]{40}$/i.test(value)) {
      provenance.push(issue('source_commit_invalid', { field }));
    }
  }
  for (const [field, value] of [
    ['itemCommitDate', itemCommitDate],
    ['monsterCommitDate', monsterCommitDate],
  ]) {
    if (typeof value !== 'string' || !ISO_DAY.test(value) ||
        !Number.isFinite(Date.parse(value + 'T00:00:00.000Z')) ||
        new Date(Date.parse(value + 'T00:00:00.000Z')).toISOString().slice(0, 10) !== value) {
      provenance.push(issue('source_commit_date_invalid', { field }));
    }
  }
  if (provenance.length) {
    return { accepted: false, items: [], npcs: [], metadata: null, reasons: provenance };
  }

  const adaptedItems = adaptKeyedExport(items, 'items');
  const adaptedNpcs = adaptKeyedExport(monsters, 'npcs');
  const reasons = [...adaptedItems.reasons, ...adaptedNpcs.reasons];
  if (!adaptedItems.accepted || !adaptedNpcs.accepted || reasons.length) {
    return { accepted: false, items: [], npcs: [], metadata: null, reasons };
  }

  return {
    accepted: true,
    items: adaptedItems.records,
    npcs: adaptedNpcs.records,
    metadata: {
      source: 'RSPSApp/osrsreboxed-db',
      items: {
        ...adaptedItems.metadata,
        commit: itemCommit,
        commitDate: itemCommitDate,
      },
      npcs: {
        ...adaptedNpcs.metadata,
        commit: monsterCommit,
        commitDate: monsterCommitDate,
      },
      rawDataPublished: false,
    },
    reasons: [],
  };
}
