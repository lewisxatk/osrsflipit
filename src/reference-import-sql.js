import { referenceImportTargets } from './reference-import-plan.js';

const TARGETS = Object.freeze({
  items: Object.freeze({
    table: referenceImportTargets.items.table,
    idColumn: 'item_id',
    columns: referenceImportTargets.items.columns,
  }),
  npcs: Object.freeze({
    table: referenceImportTargets.npcs.table,
    idColumn: 'npc_id',
    columns: referenceImportTargets.npcs.columns,
  }),
});

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const issue = (code, details = {}) => ({ code, ...details });

/** Return a fixed, parameterised D1 UPSERT statement for a supported dataset. */
export function buildReferenceUpsertSql(dataset) {
  const target = Object.prototype.hasOwnProperty.call(TARGETS, dataset) ? TARGETS[dataset] : null;
  if (!target) throw new Error('Unsupported reference dataset.');

  const columns = [...target.columns];
  const placeholders = columns.map(() => '?').join(', ');
  const updates = columns
    .filter(column => column !== target.idColumn)
    .map(column => column + ' = excluded.' + column)
    .join(', ');

  return 'INSERT INTO ' + target.table + ' (' + columns.join(', ') + ') VALUES (' +
    placeholders + ') ON CONFLICT(' + target.idColumn + ') DO UPDATE SET ' + updates;
}

/**
 * Bind a fully normalised and enrichment-merged row in the exact migration
 * column order. Missing/undefined fields are rejected instead of being
 * silently converted into null.
 */
export function bindReferenceUpsertRow(dataset, row) {
  const target = Object.prototype.hasOwnProperty.call(TARGETS, dataset) ? TARGETS[dataset] : null;
  if (!target) return { accepted: false, values: [], reasons: [issue('dataset_unsupported')] };
  if (!isRecord(row)) return { accepted: false, values: [], reasons: [issue('row_invalid')] };

  const reasons = [];
  for (const column of target.columns) {
    if (!Object.prototype.hasOwnProperty.call(row, column) || row[column] === undefined) {
      reasons.push(issue('row_column_missing', { column }));
    }
  }
  const id = row[target.idColumn];
  if (!Number.isSafeInteger(id) || id <= 0) {
    reasons.push(issue('row_id_invalid', { column: target.idColumn, id }));
  }
  if (reasons.length) return { accepted: false, values: [], reasons };

  return {
    accepted: true,
    values: target.columns.map(column => row[column]),
    reasons: [],
  };
}

/** Prepare parameter arrays for D1Database.batch; never executes SQL. */
export function prepareReferenceUpsertBatch(dataset, mergeResult) {
  if (!isRecord(mergeResult) || mergeResult.accepted !== true ||
      mergeResult.mergePolicyVersion !== 1 || mergeResult.dataset !== dataset ||
      !Array.isArray(mergeResult.rows) || mergeResult.rows.length === 0) {
    return { accepted: false, sql: null, statements: [], reasons: [issue('merge_result_required')] };
  }
  const rows = mergeResult.rows;
  if (rows.length > 100) {
    return { accepted: false, sql: null, statements: [], reasons: [issue('batch_size_exceeded', { maximum: 100 })] };
  }
  let sql;
  try {
    sql = buildReferenceUpsertSql(dataset);
  } catch {
    return { accepted: false, sql: null, statements: [], reasons: [issue('dataset_unsupported')] };
  }

  const statements = [];
  const reasons = [];
  const seenIds = new Set();
  const idColumn = TARGETS[dataset].idColumn;
  rows.forEach((row, index) => {
    const bound = bindReferenceUpsertRow(dataset, row);
    if (!bound.accepted) {
      reasons.push(...bound.reasons.map(reason => ({ ...reason, index })));
      return;
    }
    const id = row[idColumn];
    if (seenIds.has(id)) {
      reasons.push(issue('row_id_duplicate', { index, id, column: idColumn }));
      return;
    }
    seenIds.add(id);
    statements.push({ sql, values: bound.values });
  });
  if (reasons.length) {
    return { accepted: false, sql, statements: [], reasons };
  }
  return { accepted: true, sql, statements, reasons: [] };
}
