import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mergeReferenceImportRows } from '../src/reference-import-merge.js';
import {
  prepareReferenceImportTransaction,
  verifyReferenceImportTransactionResults,
} from '../src/reference-import-transaction.js';

const item = (id, overrides = {}) => ({
  item_id: id, name: 'Steel cannonball', examine: 'Ammo.',
  members: 0, tradeable: 1, icon: null, value: 5, high_alch: null,
  ge_limit: null, stackable: 1, noted: 0, linked_id: null,
  data_json: JSON.stringify({ id, name: 'Steel cannonball' }),
  updated_at: 100,
  ...overrides,
});

const cursor = { schemaVersion: 1, revision: 'build-243-cache-2807', itemsIndex: 2, npcsIndex: 0, completedRows: 2 };

function createDb({ day = '2027-01-01', writes = 0, softLimit = 25000 } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE data_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE osrs_items (
      item_id INTEGER PRIMARY KEY, name TEXT, examine TEXT, members INTEGER,
      tradeable INTEGER, icon TEXT, value INTEGER, high_alch INTEGER, ge_limit INTEGER,
      stackable INTEGER, noted INTEGER, linked_id INTEGER, data_json TEXT, updated_at INTEGER
    );
    CREATE TABLE osrs_npcs (
      npc_id INTEGER PRIMARY KEY, name TEXT, combat_level INTEGER, hitpoints INTEGER,
      attack_level INTEGER, strength_level INTEGER, defence_level INTEGER,
      ranged_level INTEGER, magic_level INTEGER, attributes_json TEXT, data_json TEXT,
      updated_at INTEGER
    );
  `);
  db.prepare('INSERT INTO data_meta (key,value,updated_at) VALUES (?,?,?)')
    .run('d1_write_budget', JSON.stringify({ day, writes }), 1);
  db.prepare('INSERT INTO data_meta (key,value,updated_at) VALUES (?,?,?)')
    .run('d1_writer_config', JSON.stringify({ softLimit }), 1);
  return db;
}

function makeTransaction({
  existingCheckpoint = null,
  writes = 0,
  softLimit = 25000,
  rows = [item(1), item(2)],
  isComplete = false,
} = {}) {
  const mergeResult = mergeReferenceImportRows({
    dataset: 'items',
    incomingRows: rows,
    existingRows: [],
  });
  const nextCursor = { ...cursor, itemsIndex: cursor.itemsIndex + rows.length, completedRows: cursor.completedRows + rows.length };
  return prepareReferenceImportTransaction({
    dataset: 'items',
    mergeResult,
    runId: 'build-243-cache-2807:items:0-' + rows.length,
    revision: 'build-243-cache-2807',
    day: '2027-01-01',
    expectedCheckpointJson: existingCheckpoint,
    nextCursor,
    softLimit,
    estimatedRowsWritten: rows.length + 8,
    isComplete,
    updatedAt: 1000,
  });
}

function executeBatch(db, plan) {
  db.exec('BEGIN');
  try {
    const results = plan.statements.map(statement => {
      const result = db.prepare(statement.sql).run(...statement.values);
      return { meta: { changes: Number(result.changes), rows_written: Number(result.changes) } };
    });
    db.exec('COMMIT');
    return results;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

test('executes budget reservation, guarded UPSERTs and cursor commit atomically in SQLite', () => {
  const db = createDb();
  const plan = makeTransaction();
  assert.equal(plan.accepted, true);
  const results = executeBatch(db, plan);
  const verified = verifyReferenceImportTransactionResults(results, 2, plan.estimatedRowsWritten);
  assert.deepEqual(verified, {
    accepted: true,
    status: 'committed',
    rowsWritten: 2,
    estimatedRowsWritten: 10,
    actualRowsWritten: 6,
    usageObserved: true,
  });
  assert.equal(db.prepare('SELECT count(*) AS n FROM osrs_items').get().n, 2);
  assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM data_meta WHERE key='d1_write_budget'").get().value), {
    day: '2027-01-01', writes: 10,
  });
  assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM data_meta WHERE key='reference_import_checkpoint'").get().value), {
    schemaVersion: 1, revision: 'build-243-cache-2807', itemsIndex: 4, npcsIndex: 0, completedRows: 4,
  });
  assert.equal(JSON.parse(db.prepare("SELECT value FROM data_meta WHERE key='reference_import_reservation'").get().value).status, 'running');
});

test('blocks the entire batch when the daily write budget is exhausted', () => {
  const db = createDb({ writes: 24999, softLimit: 25000 });
  const plan = makeTransaction({ writes: 24999, rows: [item(1), item(2)] });
  const results = executeBatch(db, plan);
  const verified = verifyReferenceImportTransactionResults(results, 2);
  assert.deepEqual(verified, { accepted: false, status: 'not_committed', reason: 'budget_or_checkpoint_guard_rejected' });
  assert.equal(db.prepare('SELECT count(*) AS n FROM osrs_items').get().n, 0);
  assert.equal(JSON.parse(db.prepare("SELECT value FROM data_meta WHERE key='d1_write_budget'").get().value).writes, 24999);
  assert.equal(db.prepare("SELECT count(*) AS n FROM data_meta WHERE key='reference_import_checkpoint'").get().n, 0);
});

test('blocks a stale checkpoint without writing rows or consuming budget', () => {
  const db = createDb();
  db.prepare('INSERT INTO data_meta (key,value,updated_at) VALUES (?,?,?)')
    .run('reference_import_checkpoint', JSON.stringify({ schemaVersion: 1, revision: 'old', itemsIndex: 0, npcsIndex: 0, completedRows: 0 }), 1);
  const plan = makeTransaction({ existingCheckpoint: JSON.stringify({ schemaVersion: 1, revision: 'expected-other', itemsIndex: 0, npcsIndex: 0, completedRows: 0 }) });
  const results = executeBatch(db, plan);
  const verified = verifyReferenceImportTransactionResults(results, 2);
  assert.equal(verified.status, 'not_committed');
  assert.equal(db.prepare('SELECT count(*) AS n FROM osrs_items').get().n, 0);
  assert.equal(JSON.parse(db.prepare("SELECT value FROM data_meta WHERE key='d1_write_budget'").get().value).writes, 0);
});

test('rolls back the budget reservation and cursor if an UPSERT fails', () => {
  const db = createDb();
  db.exec('CREATE TRIGGER reject_item BEFORE INSERT ON osrs_items BEGIN SELECT RAISE(ABORT, "test failure"); END;');
  const plan = makeTransaction();
  assert.throws(() => executeBatch(db, plan), /test failure/);
  assert.equal(JSON.parse(db.prepare("SELECT value FROM data_meta WHERE key='d1_write_budget'").get().value).writes, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM data_meta WHERE key='reference_import_checkpoint'").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM data_meta WHERE key='reference_import_reservation'").get().n, 0);
});

test('rejects unmerged rows, invalid batch sizes and soft limits above the hard cap', () => {
  const unmerged = prepareReferenceImportTransaction({
    dataset: 'items', mergeResult: [item(1)], runId: 'r', revision: 'r',
    day: '2027-01-01', nextCursor: cursor, softLimit: 25000, updatedAt: 1,
  });
  assert.equal(unmerged.accepted, false);

  const tooMany = makeTransaction({ rows: Array.from({ length: 101 }, (_, i) => item(i + 1)) });
  assert.equal(tooMany.accepted, false);

  const tooHigh = makeTransaction({ softLimit: 25001 });
  assert.equal(tooHigh.accepted, false);
});

test('rejects impossible calendar days and malformed checkpoint JSON', () => {
  const mergeResult = mergeReferenceImportRows({
    dataset: 'items', incomingRows: [item(1)], existingRows: [],
  });
  const base = {
    dataset: 'items',
    mergeResult,
    runId: 'r1',
    revision: cursor.revision,
    nextCursor: { ...cursor, itemsIndex: 3, completedRows: 3 },
    softLimit: 25000,
    updatedAt: 1000,
  };
  assert.equal(prepareReferenceImportTransaction({
    ...base, day: '2027-02-30',
  }).accepted, false);
  assert.equal(prepareReferenceImportTransaction({
    ...base, day: '2027-01-01', expectedCheckpointJson: '{broken',
  }).accepted, false);
});

test('flags a committed batch when measured D1 writes exceed the reservation estimate', () => {
  const results = Array.from({ length: 6 }, () => ({
    meta: { changes: 1, rows_written: 3 },
  }));
  const verified = verifyReferenceImportTransactionResults(results, 2, 10);
  assert.equal(verified.accepted, false);
  assert.equal(verified.status, 'committed_usage_estimate_exceeded');
  assert.equal(verified.actualRowsWritten, 18);
});

test('allows a second atomic batch after the first advances budget and checkpoint', () => {
  const db = createDb();
  const first = makeTransaction({ rows: [item(1), item(2)] });
  const firstResults = executeBatch(db, first);
  assert.equal(verifyReferenceImportTransactionResults(
    firstResults, 2, first.estimatedRowsWritten
  ).accepted, true);

  const firstCheckpoint = {
    schemaVersion: 1,
    revision: 'build-243-cache-2807',
    itemsIndex: 4,
    npcsIndex: 0,
    completedRows: 4,
  };
  const secondCursor = { ...firstCheckpoint, itemsIndex: 5, completedRows: 5 };
  const secondMerge = mergeReferenceImportRows({
    dataset: 'items',
    incomingRows: [item(3)],
    existingRows: [],
  });
  const second = prepareReferenceImportTransaction({
    dataset: 'items',
    mergeResult: secondMerge,
    runId: 'build-243-cache-2807:items:4-5:2027-01-01',
    revision: 'build-243-cache-2807',
    day: '2027-01-01',
    expectedCheckpointJson: JSON.stringify({
      completedRows: 4,
      itemsIndex: 4,
      npcsIndex: 0,
      revision: 'build-243-cache-2807',
      schemaVersion: 1,
    }),
    nextCursor: secondCursor,
    softLimit: 25000,
    estimatedRowsWritten: 9,
    isComplete: true,
    updatedAt: 1001,
  });
  assert.equal(second.accepted, true);
  const secondResults = executeBatch(db, second);
  assert.equal(verifyReferenceImportTransactionResults(
    secondResults, 1, second.estimatedRowsWritten
  ).accepted, true);
  assert.equal(db.prepare("SELECT count(*) AS n FROM osrs_items").get().n, 3);
  assert.equal(JSON.parse(db.prepare("SELECT value FROM data_meta WHERE key='d1_write_budget'").get().value).writes, 19);
  assert.equal(JSON.parse(db.prepare("SELECT value FROM data_meta WHERE key='reference_import_reservation'").get().value).status, 'completed');
});

test('blocks a different snapshot revision while the previous snapshot is still running', () => {
  const db = createDb();
  const first = makeTransaction({ rows: [item(1)], isComplete: false });
  executeBatch(db, first);

  const secondMerge = mergeReferenceImportRows({
    dataset: 'items',
    incomingRows: [item(2)],
    existingRows: [],
  });
  const second = prepareReferenceImportTransaction({
    dataset: 'items',
    mergeResult: secondMerge,
    runId: 'build-244-cache-2808:items:0-1:2027-01-01',
    revision: 'build-244-cache-2808',
    day: '2027-01-01',
    expectedCheckpointJson: JSON.stringify({
      schemaVersion: 1,
      revision: 'build-243-cache-2807',
      itemsIndex: 3,
      npcsIndex: 0,
      completedRows: 3,
    }),
    nextCursor: {
      schemaVersion: 1,
      revision: 'build-244-cache-2808',
      itemsIndex: 1,
      npcsIndex: 0,
      completedRows: 1,
    },
    softLimit: 25000,
    estimatedRowsWritten: 9,
    isComplete: true,
    updatedAt: 1001,
  });
  assert.equal(second.accepted, true);
  const results = executeBatch(db, second);
  assert.equal(results[0].meta.changes, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM osrs_items').get().n, 1);
  assert.equal(JSON.parse(db.prepare("SELECT value FROM data_meta WHERE key='reference_import_reservation'").get().value).revision,
    'build-243-cache-2807');
});

test('allows a new snapshot revision only after the previous reservation is completed', () => {
  const db = createDb();
  const first = makeTransaction({ rows: [item(1)], isComplete: true });
  const firstResults = executeBatch(db, first);
  assert.equal(firstResults[0].meta.changes, 1);
  assert.equal(JSON.parse(db.prepare("SELECT value FROM data_meta WHERE key='reference_import_reservation'").get().value).status, 'completed');

  const incoming = mergeReferenceImportRows({
    dataset: 'items',
    incomingRows: [item(2)],
    existingRows: [],
  });
  const oldCheckpoint = JSON.stringify({
    schemaVersion: 1,
    revision: 'build-243-cache-2807',
    itemsIndex: 3,
    npcsIndex: 0,
    completedRows: 3,
  });
  const nextCursor = {
    schemaVersion: 1,
    revision: 'build-244-cache-2808',
    itemsIndex: 1,
    npcsIndex: 0,
    completedRows: 1,
  };
  const next = prepareReferenceImportTransaction({
    dataset: 'items',
    mergeResult: incoming,
    runId: 'build-244-cache-2808:items:0-1:2027-01-01',
    revision: 'build-244-cache-2808',
    day: '2027-01-01',
    expectedCheckpointJson: oldCheckpoint,
    nextCursor,
    softLimit: 25000,
    estimatedRowsWritten: 9,
    isComplete: true,
    updatedAt: 1001,
  });
  assert.equal(next.accepted, true);
  const results = executeBatch(db, next);
  assert.equal(results[0].meta.changes, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM osrs_items').get().n, 2);
  assert.equal(JSON.parse(db.prepare("SELECT value FROM data_meta WHERE key='reference_import_checkpoint'").get().value).revision,
    'build-244-cache-2808');
  assert.equal(JSON.parse(db.prepare("SELECT value FROM data_meta WHERE key='reference_import_reservation'").get().value).status, 'completed');
});

test('result verifier rejects partial or missing D1 batch results', () => {
  assert.equal(verifyReferenceImportTransactionResults([], 1).accepted, false);
  assert.equal(verifyReferenceImportTransactionResults([{ meta: { changes: 1 } }], 1).accepted, false);
  assert.equal(verifyReferenceImportTransactionResults(
    Array.from({ length: 5 }, (_, i) => ({ meta: { changes: i === 2 ? 0 : 1 } })),
    1,
  ).status, 'uncertain');
});
