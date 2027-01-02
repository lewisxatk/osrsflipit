const HARD_SOFT_LIMIT = 25_000;
const HARD_BATCH_SIZE = 100;

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const issue = (code, details = {}) => ({ code, ...details });

function validateRows(rows, idColumn, dataset, reasons) {
  if (!Array.isArray(rows)) {
    reasons.push(issue('dataset_rows_invalid', { dataset }));
    return;
  }
  let previous = 0;
  rows.forEach((row, index) => {
    const id = isRecord(row) ? row[idColumn] : null;
    if (!Number.isSafeInteger(id) || id <= 0) {
      reasons.push(issue('dataset_id_invalid', { dataset, index, id }));
    } else if (id <= previous) {
      reasons.push(issue('dataset_ids_not_strictly_sorted', { dataset, index, id, previous }));
    }
    previous = id;
  });
}

function initialCursor(revision) {
  return {
    schemaVersion: 1,
    revision,
    itemsIndex: 0,
    npcsIndex: 0,
    completedRows: 0,
  };
}

/**
 * Plan one day's bounded, resumable import work.
 *
 * The returned batches are ordered items-first then NPCs, each at most 100
 * rows. cursorAfter must only be persisted after that batch's D1 write commits.
 * This planner does not reserve budget, execute SQL or mutate a checkpoint.
 */
export function planReferenceImportDay({
  revision,
  items,
  npcs,
  cursor,
  dailyWrites,
  softLimit = HARD_SOFT_LIMIT,
  batchSize = HARD_BATCH_SIZE,
  rowWriteCosts = { items: 1, npcs: 1 },
  transactionWriteOverhead = 0,
} = {}) {
  const reasons = [];
  if (typeof revision !== 'string' || revision.trim().length === 0) {
    reasons.push(issue('revision_invalid'));
  }
  validateRows(items, 'item_id', 'items', reasons);
  validateRows(npcs, 'npc_id', 'npcs', reasons);
  if (!Number.isSafeInteger(dailyWrites) || dailyWrites < 0) {
    reasons.push(issue('daily_writes_invalid'));
  }
  if (!Number.isSafeInteger(softLimit) || softLimit <= 0 || softLimit > HARD_SOFT_LIMIT) {
    reasons.push(issue('soft_limit_invalid', { maximum: HARD_SOFT_LIMIT }));
  }
  if (!Number.isSafeInteger(batchSize) || batchSize <= 0 || batchSize > HARD_BATCH_SIZE) {
    reasons.push(issue('batch_size_invalid', { maximum: HARD_BATCH_SIZE }));
  }
  if (!isRecord(rowWriteCosts) ||
      !Number.isSafeInteger(rowWriteCosts.items) || rowWriteCosts.items < 1 ||
      !Number.isSafeInteger(rowWriteCosts.npcs) || rowWriteCosts.npcs < 1) {
    reasons.push(issue('row_write_costs_invalid'));
  }
  if (!Number.isSafeInteger(transactionWriteOverhead) || transactionWriteOverhead < 0) {
    reasons.push(issue('transaction_write_overhead_invalid'));
  }

  const activeCursor = cursor ?? initialCursor(revision);
  if (!isRecord(activeCursor) || activeCursor.schemaVersion !== 1 ||
      activeCursor.revision !== revision ||
      !Number.isSafeInteger(activeCursor.itemsIndex) || activeCursor.itemsIndex < 0 ||
      !Number.isSafeInteger(activeCursor.npcsIndex) || activeCursor.npcsIndex < 0 ||
      !Number.isSafeInteger(activeCursor.completedRows) || activeCursor.completedRows < 0) {
    reasons.push(issue('cursor_invalid_or_revision_mismatch'));
  }

  if (reasons.length) {
    return { accepted: false, status: 'blocked', reasons, batches: [], nextCursor: null };
  }
  if (activeCursor.itemsIndex > items.length || activeCursor.npcsIndex > npcs.length ||
      activeCursor.completedRows !== activeCursor.itemsIndex + activeCursor.npcsIndex) {
    return {
      accepted: false,
      status: 'blocked',
      reasons: [issue('cursor_position_invalid')],
      batches: [],
      nextCursor: null,
    };
  }

  const availableWrites = softLimit - dailyWrites;
  const remainingItems = items.length - activeCursor.itemsIndex;
  const remainingNpcs = npcs.length - activeCursor.npcsIndex;
  const totalRemaining = remainingItems + remainingNpcs;
  if (totalRemaining === 0) {
    return {
      accepted: true,
      status: 'complete',
      reasons: [],
      batches: [],
      nextCursor: activeCursor,
      plannedRows: 0,
      remainingRows: 0,
      availableWrites: Math.max(0, availableWrites),
    };
  }
  if (availableWrites <= 0) {
    return {
      accepted: true,
      status: 'paused_budget',
      reasons: [],
      batches: [],
      nextCursor: activeCursor,
      plannedRows: 0,
      remainingRows: totalRemaining,
      availableWrites: 0,
    };
  }

  const batches = [];
  let nextCursor = { ...activeCursor };
  let budget = availableWrites;

  let plannedRows = 0;
  while (budget > 0 && (nextCursor.itemsIndex < items.length || nextCursor.npcsIndex < npcs.length)) {
    const dataset = nextCursor.itemsIndex < items.length ? 'items' : 'npcs';
    const rows = dataset === 'items' ? items : npcs;
    const idColumn = dataset === 'items' ? 'item_id' : 'npc_id';
    const startIndex = dataset === 'items' ? nextCursor.itemsIndex : nextCursor.npcsIndex;
    const costPerRow = rowWriteCosts[dataset];
    const affordableRows = Math.floor((budget - transactionWriteOverhead) / costPerRow);
    if (affordableRows <= 0) break;
    const count = Math.min(batchSize, rows.length - startIndex, affordableRows);
    const estimatedRowsWritten = count * costPerRow + transactionWriteOverhead;
    const batchRows = rows.slice(startIndex, startIndex + count);
    const cursorAfter = { ...nextCursor };
    if (dataset === 'items') cursorAfter.itemsIndex += count;
    else cursorAfter.npcsIndex += count;
    cursorAfter.completedRows += count;

    batches.push({
      dataset,
      idColumn,
      startIndex,
      endIndex: startIndex + count,
      rows: batchRows,
      rowWriteCost: costPerRow,
      transactionWriteOverhead,
      estimatedRowsWritten,
      cursorAfter,
    });
    nextCursor = cursorAfter;
    budget -= estimatedRowsWritten;
    plannedRows += count;
  }

  const plannedWrites = availableWrites - budget;
  const remainingRows = items.length - nextCursor.itemsIndex + npcs.length - nextCursor.npcsIndex;
  return {
    accepted: true,
    status: remainingRows === 0 ? 'complete' : 'paused_budget',
    reasons: [],
    batches,
    nextCursor,
    plannedRows,
    plannedWrites,
    remainingRows,
    availableWrites,
  };
}
