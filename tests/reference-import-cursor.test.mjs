import test from 'node:test';
import assert from 'node:assert/strict';
import { planReferenceImportDay } from '../src/reference-import-cursor.js';

const items = count => Array.from({ length: count }, (_, index) => ({
  item_id: index + 1,
  value: index,
}));
const npcs = count => Array.from({ length: count }, (_, index) => ({
  npc_id: index + 1,
  combat_level: index,
}));

test('plans the current daily budget in bounded 100-row batches and resumes across datasets', () => {
  const result = planReferenceImportDay({
    revision: 'build-243-cache-2807',
    items: items(35095),
    npcs: npcs(17027),
    dailyWrites: 2838,
    softLimit: 25000,
    batchSize: 100,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.status, 'paused_budget');
  assert.equal(result.availableWrites, 22162);
  assert.equal(result.plannedRows, 22162);
  assert.equal(result.remainingRows, 29960);
  assert.equal(result.nextCursor.itemsIndex, 22162);
  assert.equal(result.nextCursor.npcsIndex, 0);
  assert.equal(result.batches.length, 222);
  assert.equal(result.batches.at(-1).rows.length, 62);
  assert.ok(result.batches.every(batch => batch.rows.length <= 100));
  assert.equal(result.batches.reduce((sum, batch) => sum + batch.rows.length, 0), 22162);
});

test('resumes the next day and crosses from remaining items into NPCs without gaps', () => {
  const first = planReferenceImportDay({
    revision: 'r1', items: items(35095), npcs: npcs(17027),
    dailyWrites: 2838, softLimit: 25000,
  });
  const second = planReferenceImportDay({
    revision: 'r1', items: items(35095), npcs: npcs(17027),
    cursor: first.nextCursor, dailyWrites: 0, softLimit: 25000,
  });
  assert.equal(second.plannedRows, 25000);
  assert.equal(second.nextCursor.itemsIndex, 35095);
  assert.equal(second.nextCursor.npcsIndex, 12067);
  assert.equal(second.remainingRows, 4960);
  assert.equal(second.batches[0].dataset, 'items');
  assert.equal(second.batches.at(-1).dataset, 'npcs');

  const third = planReferenceImportDay({
    revision: 'r1', items: items(35095), npcs: npcs(17027),
    cursor: second.nextCursor, dailyWrites: 0, softLimit: 25000,
  });
  assert.equal(third.status, 'complete');
  assert.equal(third.plannedRows, 4960);
  assert.equal(third.nextCursor.completedRows, 52122);
});

test('budgets indexed row writes plus per-transaction metadata overhead', () => {
  const result = planReferenceImportDay({
    revision: 'indexed-r1',
    items: items(35095),
    npcs: npcs(17027),
    dailyWrites: 273,
    softLimit: 25000,
    batchSize: 100,
    rowWriteCosts: { items: 3, npcs: 2 },
    transactionWriteOverhead: 8,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.plannedRows, 8026);
  assert.equal(result.plannedWrites, 24726);
  assert.equal(result.availableWrites, 24727);
  assert.equal(result.remainingRows, 44096);
  assert.ok(result.batches.every(batch =>
    batch.estimatedRowsWritten === batch.rows.length * batch.rowWriteCost + 8 &&
    batch.estimatedRowsWritten <= 308
  ));
  assert.equal(result.batches.at(-1).rows.length, 26);
});

test('does not plan writes when the daily budget is exhausted', () => {
  const result = planReferenceImportDay({
    revision: 'r1', items: items(10), npcs: npcs(10),
    dailyWrites: 25000, softLimit: 25000,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.status, 'paused_budget');
  assert.equal(result.plannedRows, 0);
  assert.deepEqual(result.batches, []);
});

test('blocks a cursor from another source revision', () => {
  const result = planReferenceImportDay({
    revision: 'r2', items: items(1), npcs: npcs(1),
    cursor: { schemaVersion: 1, revision: 'r1', itemsIndex: 0, npcsIndex: 0, completedRows: 0 },
    dailyWrites: 0,
  });
  assert.equal(result.accepted, false);
  assert.ok(result.reasons.some(reason => reason.code === 'cursor_invalid_or_revision_mismatch'));
});

test('blocks unsorted IDs, duplicate IDs and unsafe budget settings', () => {
  const unsorted = planReferenceImportDay({
    revision: 'r1',
    items: [{ item_id: 2 }, { item_id: 1 }],
    npcs: [],
    dailyWrites: 0,
  });
  assert.equal(unsorted.accepted, false);
  assert.ok(unsorted.reasons.some(reason => reason.code === 'dataset_ids_not_strictly_sorted'));

  const tooLarge = planReferenceImportDay({
    revision: 'r1', items: items(1), npcs: [],
    dailyWrites: 0, softLimit: 25001,
  });
  assert.equal(tooLarge.accepted, false);
  assert.ok(tooLarge.reasons.some(reason => reason.code === 'soft_limit_invalid'));
});
