import { canonicalizeReferenceJson } from './reference-snapshot-measure.js';
import { referenceImportTargets } from './reference-import-plan.js';
import { bindReferenceUpsertRow } from './reference-import-sql.js';
import { aggregateD1WriteUsage } from './d1-write-budget.js';

const HARD_DAILY_LIMIT = 25_000;
const HARD_BATCH_SIZE = 100;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const issue = (code, details = {}) => ({ code, ...details });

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

function budgetReservationSql() {
  return `UPDATE data_meta
SET value = json_set(value, '$.writes',
      CAST(json_extract(value, '$.writes') AS INTEGER) + ?),
    updated_at = ?
WHERE key = 'd1_write_budget'
  AND json_type(value, '$.day') = 'text'
  AND json_extract(value, '$.day') = ?
  AND json_type(value, '$.writes') IN ('integer', 'real')
  AND CAST(json_extract(value, '$.writes') AS INTEGER) = json_extract(value, '$.writes')
  AND CAST(json_extract(value, '$.writes') AS INTEGER) + ? <= ?
  AND CAST(json_extract(
    (SELECT value FROM data_meta WHERE key = 'd1_writer_config'),
    '$.softLimit'
  ) AS INTEGER) = ?
  AND (
    NOT EXISTS (
      SELECT 1 FROM data_meta WHERE key = 'reference_import_reservation'
    )
    OR EXISTS (
      SELECT 1 FROM data_meta
      WHERE key = 'reference_import_reservation'
        AND json_extract(value, '$.status') = 'running'
        AND json_extract(value, '$.revision') = ?
    )
    OR EXISTS (
      SELECT 1 FROM data_meta
      WHERE key = 'reference_import_reservation'
        AND json_extract(value, '$.status') = 'committed'
        AND json_extract(value, '$.revision') = ?
    )
    OR EXISTS (
      SELECT 1 FROM data_meta
      WHERE key = 'reference_import_reservation'
        AND json_extract(value, '$.status') = 'completed'
    )
  )
  AND (
    (? IS NULL AND NOT EXISTS (
      SELECT 1 FROM data_meta WHERE key = 'reference_import_checkpoint'
    ))
    OR EXISTS (
      SELECT 1 FROM data_meta
      WHERE key = 'reference_import_checkpoint' AND value = ?
    )
  )`;
}

function reservationMarkerSql() {
  return `INSERT INTO data_meta (key, value, updated_at)
SELECT 'reference_import_reservation', ?, ?
WHERE changes() = 1
ON CONFLICT(key) DO UPDATE SET
  value = excluded.value,
  updated_at = excluded.updated_at`;
}

function guardedUpsertSql(dataset) {
  const target = TARGETS[dataset];
  const columns = [...target.columns];
  const placeholders = columns.map(() => '?').join(', ');
  const updates = columns
    .filter(column => column !== target.idColumn)
    .map(column => column + ' = excluded.' + column)
    .join(', ');
  return `INSERT INTO ${target.table} (${columns.join(', ')})
SELECT ${placeholders}
WHERE EXISTS (
  SELECT 1 FROM data_meta
  WHERE key = 'reference_import_reservation'
    AND json_extract(value, '$.runId') = ?
    AND json_extract(value, '$.status') = 'reserved'
)
ON CONFLICT(${target.idColumn}) DO UPDATE SET ${updates}`;
}

function checkpointSql() {
  return `INSERT INTO data_meta (key, value, updated_at)
SELECT 'reference_import_checkpoint', ?, ?
WHERE EXISTS (
  SELECT 1 FROM data_meta
  WHERE key = 'reference_import_reservation'
    AND json_extract(value, '$.runId') = ?
    AND json_extract(value, '$.status') = 'reserved'
)
ON CONFLICT(key) DO UPDATE SET
  value = excluded.value,
  updated_at = excluded.updated_at`;
}

function finalizeReservationSql() {
  return `UPDATE data_meta
SET value = json_set(value, '$.status', json_extract(value, '$.nextStatus')),
    updated_at = ?
WHERE key = 'reference_import_reservation'
  AND json_extract(value, '$.runId') = ?
  AND json_extract(value, '$.status') = 'reserved'
  AND json_extract(value, '$.nextStatus') IN ('running', 'completed')`;
}

/**
 * Prepare one atomic D1Database.batch transaction.
 *
 * Required execution order:
 * 1) reserve the daily row budget, guarded by the exact day/config/checkpoint;
 * 2) create a run-specific reservation marker only if step 1 changed one row;
 * 3) execute guarded UPSERTs only while that marker is reserved;
 * 4) persist the next checkpoint; and
 * 5) mark the reservation committed.
 *
 * The caller MUST submit the returned statements in one D1Database.batch call.
 * Never execute these statements individually. This module never executes SQL.
 */
export function prepareReferenceImportTransaction({
  dataset,
  mergeResult,
  runId,
  revision,
  day,
  expectedCheckpointJson = null,
  nextCursor,
  softLimit,
  estimatedRowsWritten,
  isComplete = false,
  updatedAt,
} = {}) {
  const target = Object.prototype.hasOwnProperty.call(TARGETS, dataset) ? TARGETS[dataset] : null;
  if (!target) return { accepted: false, statements: [], reasons: [issue('dataset_unsupported')] };
  if (!isRecord(mergeResult) || mergeResult.accepted !== true ||
      mergeResult.mergePolicyVersion !== 1 || mergeResult.dataset !== dataset ||
      !Array.isArray(mergeResult.rows) || mergeResult.rows.length === 0 ||
      mergeResult.rows.length > HARD_BATCH_SIZE) {
    return { accepted: false, statements: [], reasons: [issue('merge_result_required_or_batch_invalid')] };
  }
  if (typeof runId !== 'string' || runId.trim().length === 0 || runId.length > 128) {
    return { accepted: false, statements: [], reasons: [issue('run_id_invalid')] };
  }
  if (typeof revision !== 'string' || revision.trim().length === 0 ||
      !isRecord(nextCursor) || nextCursor.revision !== revision ||
      nextCursor.schemaVersion !== 1 ||
      !Number.isSafeInteger(nextCursor.itemsIndex) || nextCursor.itemsIndex < 0 ||
      !Number.isSafeInteger(nextCursor.npcsIndex) || nextCursor.npcsIndex < 0 ||
      !Number.isSafeInteger(nextCursor.completedRows) || nextCursor.completedRows < 0 ||
      nextCursor.completedRows !== nextCursor.itemsIndex + nextCursor.npcsIndex) {
    return { accepted: false, statements: [], reasons: [issue('cursor_revision_invalid')] };
  }
  const parsedDay = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? Date.parse(day + 'T00:00:00.000Z')
    : NaN;
  if (!Number.isFinite(parsedDay) || new Date(parsedDay).toISOString().slice(0, 10) !== day) {
    return { accepted: false, statements: [], reasons: [issue('budget_day_invalid')] };
  }
  if (expectedCheckpointJson !== null) {
    if (typeof expectedCheckpointJson !== 'string') {
      return { accepted: false, statements: [], reasons: [issue('expected_checkpoint_invalid')] };
    }
    try {
      const expectedCheckpoint = JSON.parse(expectedCheckpointJson);
      if (!isRecord(expectedCheckpoint) || expectedCheckpoint.schemaVersion !== 1) throw new Error('Invalid checkpoint.');
    } catch {
      return { accepted: false, statements: [], reasons: [issue('expected_checkpoint_invalid')] };
    }
  }
  if (!Number.isSafeInteger(softLimit) || softLimit <= 0 || softLimit > HARD_DAILY_LIMIT) {
    return { accepted: false, statements: [], reasons: [issue('soft_limit_invalid', { maximum: HARD_DAILY_LIMIT })] };
  }
  if (!Number.isSafeInteger(estimatedRowsWritten) || estimatedRowsWritten < mergeResult.rows.length ||
      estimatedRowsWritten > HARD_DAILY_LIMIT) {
    return { accepted: false, statements: [], reasons: [issue('estimated_rows_written_invalid')] };
  }
  if (typeof isComplete !== 'boolean') {
    return { accepted: false, statements: [], reasons: [issue('completion_flag_invalid')] };
  }
  if (!Number.isSafeInteger(updatedAt) || updatedAt <= 0) {
    return { accepted: false, statements: [], reasons: [issue('updated_at_invalid')] };
  }

  const seen = new Set();
  const boundRows = [];
  const reasons = [];
  for (let index = 0; index < mergeResult.rows.length; index += 1) {
    const row = mergeResult.rows[index];
    const bound = bindReferenceUpsertRow(dataset, row);
    if (!bound.accepted) {
      reasons.push(...bound.reasons.map(reason => ({ ...reason, index })));
      continue;
    }
    const id = row[target.idColumn];
    if (seen.has(id)) reasons.push(issue('row_id_duplicate', { index, id }));
    else seen.add(id);
    boundRows.push({ id, values: bound.values });
  }
  if (reasons.length) return { accepted: false, statements: [], reasons };

  const writeCount = boundRows.length;
  const reservation = canonicalizeReferenceJson({
    schemaVersion: 1,
    runId,
    revision,
    dataset,
    day,
    writeCount,
    estimatedRowsWritten,
    status: 'reserved',
    nextStatus: isComplete ? 'completed' : 'running',
    nextCursor,
  });
  const nextCheckpoint = canonicalizeReferenceJson(nextCursor);
  const statements = [
    {
      kind: 'reserve_budget',
      sql: budgetReservationSql(),
      values: [
        estimatedRowsWritten, updatedAt, day, estimatedRowsWritten, softLimit, softLimit,
        revision, revision, expectedCheckpointJson, expectedCheckpointJson,
      ],
    },
    {
      kind: 'create_reservation',
      sql: reservationMarkerSql(),
      values: [reservation, updatedAt],
    },
  ];

  for (const row of boundRows) {
    statements.push({
      kind: 'upsert_row',
      dataset,
      id: row.id,
      sql: guardedUpsertSql(dataset),
      values: [...row.values, runId],
    });
  }

  statements.push({
    kind: 'save_checkpoint',
    sql: checkpointSql(),
    values: [nextCheckpoint, updatedAt, runId],
  });
  statements.push({
    kind: 'finalize_reservation',
    sql: finalizeReservationSql(),
    values: [updatedAt, runId],
  });

  return {
    accepted: true,
    status: 'ready_for_atomic_batch',
    dataset,
    revision,
    runId,
    day,
    writeCount,
    estimatedRowsWritten,
    statementCount: statements.length,
    statements,
    reasons: [],
  };
}

/** Validate the per-statement D1 results returned by one atomic batch call. */
export function verifyReferenceImportTransactionResults(
  results,
  expectedRows,
  estimatedRowsWritten = null,
) {
  if (!Array.isArray(results) || !Number.isSafeInteger(expectedRows) ||
      expectedRows <= 0 || expectedRows > HARD_BATCH_SIZE ||
      results.length !== expectedRows + 4 ||
      (estimatedRowsWritten !== null &&
        (!Number.isSafeInteger(estimatedRowsWritten) || estimatedRowsWritten < expectedRows))) {
    return { accepted: false, status: 'blocked', reason: 'batch_result_shape_invalid' };
  }
  const changes = results.map(result => result?.meta?.changes);
  if (changes[0] === 0) {
    return { accepted: false, status: 'not_committed', reason: 'budget_or_checkpoint_guard_rejected' };
  }
  if (changes.some(value => value !== 1)) {
    return { accepted: false, status: 'uncertain', reason: 'atomic_batch_result_mismatch' };
  }

  const usage = aggregateD1WriteUsage(results);
  if (usage.complete && estimatedRowsWritten !== null &&
      usage.totalRowsWritten > estimatedRowsWritten) {
    return {
      accepted: false,
      status: 'committed_usage_estimate_exceeded',
      reason: 'actual_d1_rows_written_exceeded_reservation',
      rowsWritten: expectedRows,
      estimatedRowsWritten,
      actualRowsWritten: usage.totalRowsWritten,
    };
  }
  return {
    accepted: true,
    status: 'committed',
    rowsWritten: expectedRows,
    estimatedRowsWritten,
    actualRowsWritten: usage.complete ? usage.totalRowsWritten : null,
    usageObserved: usage.complete,
  };
}
