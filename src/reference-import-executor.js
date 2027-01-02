import { mergeReferenceImportRows } from './reference-import-merge.js';
import { planReferenceImportDay } from './reference-import-cursor.js';
import { referenceImportTargets } from './reference-import-plan.js';
import {
  prepareReferenceImportTransaction,
  verifyReferenceImportTransactionResults,
} from './reference-import-transaction.js';
import { canonicalizeReferenceJson } from './reference-snapshot-measure.js';

const META_KEYS = [
  'd1_write_budget',
  'd1_writer_config',
  'reference_import_checkpoint',
  'reference_import_reservation',
];

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const issue = (code, details = {}) => ({ code, ...details });

function rowsFromResult(result) {
  if (Array.isArray(result)) return result;
  if (isRecord(result) && Array.isArray(result.results)) return result.results;
  return null;
}

function parseMetaValue(row, key, reasons) {
  if (!row) return null;
  try {
    const value = JSON.parse(row.value);
    if (!isRecord(value)) throw new Error('Expected a JSON object.');
    return value;
  } catch {
    reasons.push(issue('meta_json_invalid', { key }));
    return null;
  }
}

async function readMeta(db) {
  const placeholders = META_KEYS.map(() => '?').join(', ');
  const result = await db.prepare(
    'SELECT key, value FROM data_meta WHERE key IN (' + placeholders + ')'
  ).bind(...META_KEYS).all();
  const rows = rowsFromResult(result);
  if (!rows) return { accepted: false, reasons: [issue('meta_query_result_invalid')] };
  const byKey = new Map(rows.map(row => [row.key, row]));
  const reasons = [];
  const budget = parseMetaValue(byKey.get('d1_write_budget'), 'd1_write_budget', reasons);
  const config = parseMetaValue(byKey.get('d1_writer_config'), 'd1_writer_config', reasons);
  const checkpointRow = byKey.get('reference_import_checkpoint') ?? null;
  const checkpoint = parseMetaValue(checkpointRow, 'reference_import_checkpoint', reasons);
  const reservation = parseMetaValue(byKey.get('reference_import_reservation'), 'reference_import_reservation', reasons);
  if (!budget) reasons.push(issue('write_budget_missing'));
  if (!config) reasons.push(issue('writer_config_missing'));
  if (reasons.length) return { accepted: false, reasons };
  return {
    accepted: true,
    budget,
    config,
    checkpoint,
    checkpointJson: checkpointRow?.value ?? null,
    reservation,
  };
}

async function readIndexCount(db, table) {
  const allowed = new Set(['data_meta', 'osrs_items', 'osrs_npcs']);
  if (!allowed.has(table)) throw new Error('Unsupported import table.');
  const result = await db.prepare('PRAGMA index_list(' + table + ')').all();
  const rows = rowsFromResult(result);
  if (!rows) throw new Error('D1 index metadata query returned an invalid result.');
  return rows.length;
}

async function readWriteCosts(db) {
  const [itemIndexes, npcIndexes, metaIndexes] = await Promise.all([
    readIndexCount(db, 'osrs_items'),
    readIndexCount(db, 'osrs_npcs'),
    readIndexCount(db, 'data_meta'),
  ]);
  return {
    rowWriteCosts: {
      items: 1 + itemIndexes,
      npcs: 1 + npcIndexes,
    },
    // Four metadata mutations reserve/finalise the budget, reservation and
    // checkpoint. Count one table row plus all its indexes for each.
    transactionWriteOverhead: 4 * (1 + metaIndexes),
  };
}

async function readExistingRows(db, dataset, rows) {
  const target = referenceImportTargets[dataset];
  const idColumn = dataset === 'items' ? 'item_id' : 'npc_id';
  const columns = [...target.columns];
  const ids = rows.map(row => row[idColumn]);
  const placeholders = ids.map(() => '?').join(', ');
  const sql = 'SELECT ' + columns.join(', ') + ' FROM ' + target.table +
    ' WHERE ' + idColumn + ' IN (' + placeholders + ')';
  const result = await db.prepare(sql).bind(...ids).all();
  return rowsFromResult(result);
}

/**
 * Prepare and execute exactly one bounded import batch against a D1Database.
 *
 * This is intentionally not wired into the deployed Worker. The caller must
 * supply the test-only D1 binding and already-preflighted item/NPC row arrays.
 * A single D1Database.batch call atomically reserves budget, upserts rows and
 * advances the checkpoint. No rows outside the supplied batch are touched.
 */
export async function executeNextReferenceImportBatch({
  db,
  revision,
  items,
  npcs,
  nowMs = Date.now(),
  batchSize = 100,
} = {}) {
  if (!db || typeof db.prepare !== 'function' || typeof db.batch !== 'function') {
    return { accepted: false, status: 'blocked', reasons: [issue('d1_binding_invalid')] };
  }
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0) {
    return { accepted: false, status: 'blocked', reasons: [issue('clock_invalid')] };
  }

  let state;
  try {
    state = await readMeta(db);
  } catch {
    return { accepted: false, status: 'blocked', reasons: [issue('meta_read_failed')] };
  }
  if (!state.accepted) return { accepted: false, status: 'blocked', reasons: state.reasons };

  const reservationStatus = state.reservation?.status ?? null;
  const reservationRevision = state.reservation?.revision ?? null;
  const knownReservationStatuses = new Set(['reserved', 'running', 'completed', 'committed']);
  if (reservationStatus !== null && !knownReservationStatuses.has(reservationStatus)) {
    return { accepted: false, status: 'blocked', reasons: [issue('import_reservation_status_invalid')] };
  }
  if (reservationStatus === 'reserved') {
    return { accepted: false, status: 'blocked', reasons: [issue('another_import_batch_reserved')] };
  }
  if (reservationStatus === 'running' &&
      (reservationRevision !== revision || !state.checkpoint ||
       state.checkpoint.revision !== revision)) {
    return {
      accepted: false,
      status: 'blocked',
      reasons: [issue('another_snapshot_import_in_progress', {
        activeRevision: reservationRevision,
        requestedRevision: revision,
      })],
    };
  }
  if (reservationStatus === 'completed') {
    if (!state.checkpoint || state.checkpoint.revision !== reservationRevision) {
      return { accepted: false, status: 'blocked', reasons: [issue('completed_import_checkpoint_invalid')] };
    }
  }
  if (reservationStatus === 'committed' &&
      (reservationRevision !== revision || !state.checkpoint ||
       state.checkpoint.revision !== revision)) {
    return {
      accepted: false,
      status: 'blocked',
      reasons: [issue('legacy_import_completion_unverified', {
        activeRevision: reservationRevision,
        requestedRevision: revision,
      })],
    };
  }

  let cursorForPlan = state.checkpoint;
  if (state.checkpoint && state.checkpoint.revision !== revision) {
    if (reservationStatus !== 'completed') {
      return {
        accepted: false,
        status: 'blocked',
        reasons: [issue('previous_snapshot_not_completed', {
          activeRevision: state.checkpoint.revision,
          requestedRevision: revision,
        })],
      };
    }
    cursorForPlan = null;
  }
  if (!state.checkpoint && (reservationStatus === 'running' ||
      reservationStatus === 'completed' || reservationStatus === 'committed')) {
    return { accepted: false, status: 'blocked', reasons: [issue('import_checkpoint_missing')] };
  }
  if (reservationStatus === 'completed' && cursorForPlan &&
      (cursorForPlan.itemsIndex < items.length || cursorForPlan.npcsIndex < npcs.length)) {
    return {
      accepted: false,
      status: 'blocked',
      reasons: [issue('completed_import_cursor_incomplete')],
    };
  }

  const today = new Date(nowMs).toISOString().slice(0, 10);
  if (state.budget.day !== today) {
    return { accepted: false, status: 'blocked', reasons: [issue('budget_day_mismatch', {
      budgetDay: state.budget.day,
      currentDay: today,
    })] };
  }
  if (!Number.isSafeInteger(state.budget.writes) || state.budget.writes < 0 ||
      !Number.isSafeInteger(state.config.softLimit)) {
    return { accepted: false, status: 'blocked', reasons: [issue('budget_state_invalid')] };
  }

  let writeCosts;
  try {
    writeCosts = await readWriteCosts(db);
  } catch {
    return { accepted: false, status: 'blocked', reasons: [issue('index_metadata_read_failed')] };
  }
  const plan = planReferenceImportDay({
    revision,
    items,
    npcs,
    cursor: cursorForPlan,
    dailyWrites: state.budget.writes,
    softLimit: state.config.softLimit,
    batchSize,
    ...writeCosts,
  });
  if (!plan.accepted) {
    return { accepted: false, status: 'blocked', reasons: plan.reasons };
  }
  if (plan.batches.length === 0) {
    return {
      accepted: true,
      status: plan.status,
      rowsWritten: 0,
      remainingRows: plan.remainingRows,
      cursor: state.checkpoint,
    };
  }

  const batch = plan.batches[0];
  let existingRows;
  try {
    existingRows = await readExistingRows(db, batch.dataset, batch.rows);
  } catch {
    return { accepted: false, status: 'blocked', reasons: [issue('existing_rows_query_failed')] };
  }
  if (!existingRows) {
    return { accepted: false, status: 'blocked', reasons: [issue('existing_rows_query_invalid')] };
  }
  const mergeResult = mergeReferenceImportRows({
    dataset: batch.dataset,
    incomingRows: batch.rows,
    existingRows,
  });
  if (!mergeResult.accepted) {
    return { accepted: false, status: 'blocked', reasons: mergeResult.reasons };
  }

  const runId = revision + ':' + batch.dataset + ':' + batch.startIndex + '-' + batch.endIndex + ':' + today;
  const transaction = prepareReferenceImportTransaction({
    dataset: batch.dataset,
    mergeResult,
    runId,
    revision,
    day: today,
    expectedCheckpointJson: state.checkpointJson,
    nextCursor: batch.cursorAfter,
    softLimit: state.config.softLimit,
    estimatedRowsWritten: batch.estimatedRowsWritten,
    isComplete: batch.cursorAfter.itemsIndex === items.length &&
      batch.cursorAfter.npcsIndex === npcs.length,
    updatedAt: nowMs,
  });
  if (!transaction.accepted) {
    return { accepted: false, status: 'blocked', reasons: transaction.reasons };
  }

  let results;
  try {
    const statements = transaction.statements.map(statement =>
      db.prepare(statement.sql).bind(...statement.values)
    );
    results = await db.batch(statements);
  } catch {
    // D1Database.batch is atomic; a thrown statement rolls the transaction back.
    return { accepted: false, status: 'failed', reasons: [issue('d1_atomic_batch_failed')] };
  }

  const verified = verifyReferenceImportTransactionResults(
    results,
    transaction.writeCount,
    transaction.estimatedRowsWritten,
  );
  if (!verified.accepted && verified.status === 'committed_usage_estimate_exceeded') {
    return {
      accepted: false,
      committed: true,
      status: 'committed_usage_estimate_exceeded',
      rowsWritten: transaction.writeCount,
      estimatedRowsWritten: transaction.estimatedRowsWritten,
      actualRowsWritten: verified.actualRowsWritten,
      cursor: batch.cursorAfter,
      reasons: [issue('d1_write_estimate_was_not_conservative')],
    };
  }
  if (!verified.accepted && verified.status === 'uncertain') {
    try {
      const refreshed = await readMeta(db);
      if (refreshed.accepted && refreshed.checkpointJson === canonicalizeReferenceJson(batch.cursorAfter)) {
        return {
          accepted: true,
          status: 'committed_reconciled',
          dataset: batch.dataset,
          rowsWritten: transaction.writeCount,
          recordsImported: transaction.writeCount,
          estimatedD1RowsWritten: transaction.estimatedRowsWritten,
          actualD1RowsWritten: null,
          d1UsageObserved: false,
          remainingRows: items.length - batch.cursorAfter.itemsIndex + npcs.length - batch.cursorAfter.npcsIndex,
          cursor: batch.cursorAfter,
        };
      }
    } catch {
      return { accepted: false, status: 'uncertain', reasons: [issue('commit_reconciliation_failed')] };
    }
  }
  if (!verified.accepted) {
    let currentState = null;
    try {
      const refreshed = await readMeta(db);
      if (refreshed.accepted) {
        currentState = {
          budgetDay: refreshed.budget.day,
          dailyWrites: refreshed.budget.writes,
          configuredSoftLimit: refreshed.config.softLimit,
          checkpoint: refreshed.checkpoint,
          reservationStatus: refreshed.reservation?.status ?? null,
        };
      }
    } catch {
      // Preserve the original guarded transaction result if diagnostics fail.
    }
    return {
      accepted: false,
      status: verified.status,
      reasons: [issue(verified.reason)],
      diagnostics: {
        day: today,
        dataset: batch.dataset,
        startIndex: batch.startIndex,
        endIndex: batch.endIndex,
        estimatedRowsWritten: transaction.estimatedRowsWritten,
        currentState,
      },
    };
  }

  return {
    accepted: true,
    status: 'batch_committed',
    dataset: batch.dataset,
    rowsWritten: verified.rowsWritten,
    recordsImported: verified.rowsWritten,
    estimatedD1RowsWritten: transaction.estimatedRowsWritten,
    actualD1RowsWritten: verified.actualRowsWritten,
    d1UsageObserved: verified.usageObserved,
    remainingRows: items.length - batch.cursorAfter.itemsIndex + npcs.length - batch.cursorAfter.npcsIndex,
    cursor: batch.cursorAfter,
  };
}
