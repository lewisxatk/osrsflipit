import { mergeReferenceImportRows } from './reference-import-merge.js';

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const issue = (code, details = {}) => ({ code, ...details });

/**
 * Prepare a Reboxed Wiki-data overlay for an existing canonical cache dataset.
 *
 * Unlike a primary import, an enrichment overlay is update-only: records
 * without a matching canonical D1 row are reported as unmatched and never
 * become inserts. The returned rows come from the standard enrichment merge
 * policy, which retains existing non-null values whenever Reboxed omits them
 * or marks the source row incomplete.
 *
 * Inputs are already-normalised rows from createReferenceImportPlan and rows
 * read from the canonical D1 tables. This helper is pure and does not execute
 * SQL or authorise data redistribution.
 */
export function prepareReboxedEnrichmentOverlay({
  dataset,
  incomingRows,
  existingRows,
} = {}) {
  const idColumn = dataset === 'items' ? 'item_id' : dataset === 'npcs' ? 'npc_id' : null;
  if (!idColumn) {
    return { accepted: false, status: 'blocked', dataset: dataset ?? null, rows: [], reasons: [issue('dataset_unsupported')] };
  }
  if (!Array.isArray(incomingRows) || incomingRows.length === 0) {
    return { accepted: false, status: 'blocked', dataset, rows: [], reasons: [issue('incoming_rows_invalid_or_empty')] };
  }
  if (!Array.isArray(existingRows)) {
    return { accepted: false, status: 'blocked', dataset, rows: [], reasons: [issue('existing_rows_invalid')] };
  }

  const existingById = new Map();
  const incomingById = new Map();
  const reasons = [];

  for (let index = 0; index < existingRows.length; index += 1) {
    const row = existingRows[index];
    const id = isRecord(row) ? row[idColumn] : null;
    if (!Number.isSafeInteger(id) || id <= 0) {
      reasons.push(issue('existing_id_invalid', { index, id }));
    } else if (existingById.has(id)) {
      reasons.push(issue('existing_id_duplicate', { index, id }));
    } else {
      existingById.set(id, row);
    }
  }

  for (let index = 0; index < incomingRows.length; index += 1) {
    const row = incomingRows[index];
    const id = isRecord(row) ? row[idColumn] : null;
    if (!Number.isSafeInteger(id) || id <= 0) {
      reasons.push(issue('incoming_id_invalid', { index, id }));
    } else if (incomingById.has(id)) {
      reasons.push(issue('incoming_id_duplicate', { index, id }));
    } else {
      incomingById.set(id, row);
    }
  }

  if (reasons.length) {
    return { accepted: false, status: 'blocked', dataset, rows: [], reasons };
  }

  const matchedRows = [];
  const matchedExistingRows = [];
  let incompleteMatches = 0;
  for (const [id, incoming] of incomingById) {
    const existing = existingById.get(id);
    if (!existing) continue;
    matchedRows.push(incoming);
    matchedExistingRows.push(existing);
    try {
      const data = incoming.data_json === null ? null : JSON.parse(incoming.data_json);
      if (data?.incomplete === true) incompleteMatches += 1;
    } catch {
      reasons.push(issue('incoming_data_json_invalid', { id }));
    }
  }

  if (reasons.length) {
    return { accepted: false, status: 'blocked', dataset, rows: [], reasons };
  }

  if (matchedRows.length === 0) {
    return {
      accepted: true,
      status: 'ready_for_review',
      dataset,
      idColumn,
      incomingCount: incomingRows.length,
      matchedCount: 0,
      unmatchedCount: incomingRows.length,
      incompleteMatches: 0,
      insertCount: 0,
      updateCount: 0,
      rows: [],
      reasons: [],
    };
  }

  const merged = mergeReferenceImportRows({
    dataset,
    incomingRows: matchedRows,
    existingRows: matchedExistingRows,
  });
  if (!merged.accepted) {
    return {
      accepted: false,
      status: 'blocked',
      dataset,
      rows: [],
      reasons: merged.reasons,
    };
  }
  if (merged.insertCount !== 0 || merged.updateCount !== matchedRows.length) {
    return {
      accepted: false,
      status: 'blocked',
      dataset,
      rows: [],
      reasons: [issue('overlay_merge_insert_or_count_mismatch')],
    };
  }

  return {
    accepted: true,
    status: 'ready_for_review',
    dataset,
    idColumn,
    incomingCount: incomingRows.length,
    matchedCount: matchedRows.length,
    unmatchedCount: incomingRows.length - matchedRows.length,
    incompleteMatches,
    insertCount: 0,
    updateCount: merged.updateCount,
    preservedFieldCounts: merged.preservedFieldCounts,
    preservedJsonKeyCount: merged.preservedJsonKeyCount,
    rows: merged.rows,
    reasons: [],
  };
}
