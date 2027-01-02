import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { executeNextReferenceImportBatch } from '../src/reference-import-executor.js';

const revision = 'build-243-cache-2807';
const nowMs = Date.parse('2027-01-01T12:00:00.000Z');

const item = (id, overrides = {}) => ({
  item_id: id, name: 'Steel cannonball', examine: 'Ammo.',
  members: 0, tradeable: 1, icon: null, value: 5, high_alch: null,
  ge_limit: null, stackable: 1, noted: 0, linked_id: null,
  data_json: JSON.stringify({ id, name: 'Steel cannonball' }),
  updated_at: nowMs,
  ...overrides,
});

const npc = (id, overrides = {}) => ({
  npc_id: id, name: 'Abyssal demon', combat_level: 124, hitpoints: 150,
  attack_level: 97, strength_level: 67, defence_level: 135, ranged_level: 1,
  magic_level: 1, attributes_json: null,
  data_json: JSON.stringify({ id, name: 'Abyssal demon' }),
  updated_at: nowMs,
  ...overrides,
});

function createD1({
  writes = 0,
  softLimit = 25000,
  checkpoint = null,
  reservation = null,
  reportedWriteMultiplier = 1,
} = {}) {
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
  const insert = db.prepare('INSERT INTO data_meta (key,value,updated_at) VALUES (?,?,?)');
  insert.run('d1_write_budget', JSON.stringify({ day: '2027-01-01', writes }), 1);
  insert.run('d1_writer_config', JSON.stringify({ softLimit }), 1);
  if (checkpoint) insert.run('reference_import_checkpoint', JSON.stringify(checkpoint), 1);
  if (reservation) insert.run('reference_import_reservation', JSON.stringify(reservation), 1);

  return {
    prepare(sql) {
      return {
        async all() {
          return db.prepare(sql).all();
        },
        run(...values) {
          return db.prepare(sql).run(...values);
        },
        bind(...values) {
          return {
            sql,
            values,
            async all() {
              return db.prepare(sql).all(...values);
            },
            run() {
              return db.prepare(sql).run(...values);
            },
          };
        },
      };
    },
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const results = statements.map(statement => {
          const result = statement.run();
          return {
            meta: {
              changes: Number(result.changes),
              rows_written: Number(result.changes) * reportedWriteMultiplier,
            },
          };
        });
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    raw: db,
  };
}

test('executes exactly one item batch and preserves existing Wiki enrichment', async () => {
  const db = createD1();
  db.raw.prepare('INSERT INTO osrs_items (item_id,name,icon,high_alch,ge_limit,data_json,updated_at) VALUES (?,?,?,?,?,?,?)')
    .run(2, 'Steel cannonball', 'Steel cannonball.png', 3, 11000,
      JSON.stringify({ id: 2, lowalch: 2, highalch: 3, limit: 11000 }), 1);
  const result = await executeNextReferenceImportBatch({
    db, revision, items: [item(1), item(2)], npcs: [npc(415)], nowMs,
  });
  assert.equal(result.accepted, true, JSON.stringify(result));
  assert.equal(result.status, 'batch_committed');
  assert.equal(result.dataset, 'items');
  assert.equal(result.rowsWritten, 2);
  assert.equal(result.recordsImported, 2);
  assert.equal(result.estimatedD1RowsWritten, 10);
  assert.equal(result.actualD1RowsWritten, 6);
  assert.equal(result.d1UsageObserved, true);
  assert.equal(result.remainingRows, 1);
  assert.equal(db.raw.prepare('SELECT icon FROM osrs_items WHERE item_id=2').get().icon, 'Steel cannonball.png');
  assert.equal(db.raw.prepare('SELECT count(*) AS n FROM osrs_npcs').get().n, 0);
  assert.equal(JSON.parse(db.raw.prepare("SELECT value FROM data_meta WHERE key='d1_write_budget'").get().value).writes, 10);
});

test('resumes from the committed checkpoint and imports NPCs next', async () => {
  const checkpoint = { schemaVersion: 1, revision, itemsIndex: 2, npcsIndex: 0, completedRows: 2 };
  const db = createD1({ checkpoint, writes: 2 });
  const result = await executeNextReferenceImportBatch({
    db, revision, items: [item(1), item(2)], npcs: [npc(415)], nowMs,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.dataset, 'npcs');
  assert.equal(result.rowsWritten, 1);
  assert.equal(result.status, 'batch_committed');
  assert.equal(db.raw.prepare('SELECT count(*) AS n FROM osrs_npcs').get().n, 1);
  assert.equal(
    JSON.parse(db.raw.prepare("SELECT value FROM data_meta WHERE key='reference_import_reservation'").get().value).status,
    'completed',
  );
});

test('does not write when the daily budget is exhausted or a reservation is active', async () => {
  const exhausted = createD1({ writes: 25000 });
  const noBudget = await executeNextReferenceImportBatch({
    db: exhausted, revision, items: [item(1)], npcs: [], nowMs,
  });
  assert.equal(noBudget.status, 'paused_budget');
  assert.equal(exhausted.raw.prepare('SELECT count(*) AS n FROM osrs_items').get().n, 0);

  const reserved = createD1({
    reservation: { schemaVersion: 1, runId: 'other', status: 'reserved' },
  });
  const noConcurrent = await executeNextReferenceImportBatch({
    db: reserved, revision, items: [item(1)], npcs: [], nowMs,
  });
  assert.equal(noConcurrent.accepted, false);
  assert.ok(noConcurrent.reasons.some(reason => reason.code === 'another_import_batch_reserved'));
});

test('stops after a committed batch reports more D1 writes than reserved', async () => {
  const db = createD1({ reportedWriteMultiplier: 3 });
  const result = await executeNextReferenceImportBatch({
    db, revision, items: [item(1), item(2)], npcs: [], nowMs,
  });
  assert.equal(result.accepted, false);
  assert.equal(result.committed, true);
  assert.equal(result.status, 'committed_usage_estimate_exceeded');
  assert.equal(result.estimatedRowsWritten, 10);
  assert.equal(result.actualRowsWritten, 18);
  assert.equal(db.raw.prepare('SELECT count(*) AS n FROM osrs_items').get().n, 2);
});

test('blocks a checkpoint from another snapshot revision when no completed marker exists', async () => {
  const db = createD1({
    checkpoint: { schemaVersion: 1, revision: 'old-revision', itemsIndex: 1, npcsIndex: 0, completedRows: 1 },
  });
  const result = await executeNextReferenceImportBatch({
    db, revision, items: [item(1)], npcs: [], nowMs,
  });
  assert.equal(result.accepted, false);
  assert.ok(result.reasons.some(reason => reason.code === 'previous_snapshot_not_completed'));
  assert.equal(db.raw.prepare('SELECT count(*) AS n FROM osrs_items').get().n, 0);
});

test('pins a running import to its source revision across batch boundaries', async () => {
  const oldRevision = 'build-243-cache-2807';
  const db = createD1({
    checkpoint: { schemaVersion: 1, revision: oldRevision, itemsIndex: 1, npcsIndex: 0, completedRows: 1 },
    reservation: { schemaVersion: 1, runId: 'old-run', revision: oldRevision, status: 'running' },
  });
  const result = await executeNextReferenceImportBatch({
    db,
    revision: 'build-244-cache-2808',
    items: [item(2)],
    npcs: [],
    nowMs,
  });
  assert.equal(result.accepted, false);
  assert.ok(result.reasons.some(reason => reason.code === 'another_snapshot_import_in_progress'));
  assert.equal(db.raw.prepare('SELECT count(*) AS n FROM osrs_items').get().n, 0);
});

test('starts a new revision from a clean cursor after prior revision completed', async () => {
  const oldRevision = 'build-243-cache-2807';
  const db = createD1({
    checkpoint: { schemaVersion: 1, revision: oldRevision, itemsIndex: 2, npcsIndex: 0, completedRows: 2 },
    reservation: { schemaVersion: 1, runId: 'old-run', revision: oldRevision, status: 'completed' },
  });
  const result = await executeNextReferenceImportBatch({
    db,
    revision: 'build-244-cache-2808',
    items: [item(50)],
    npcs: [],
    nowMs,
  });
  assert.equal(result.accepted, true, JSON.stringify(result));
  assert.equal(result.status, 'batch_committed');
  assert.equal(result.recordsImported, 1);
  assert.equal(result.remainingRows, 0);
  const checkpoint = JSON.parse(
    db.raw.prepare("SELECT value FROM data_meta WHERE key='reference_import_checkpoint'").get().value
  );
  assert.equal(checkpoint.revision, 'build-244-cache-2808');
  assert.equal(checkpoint.itemsIndex, 1);
  const reservation = JSON.parse(
    db.raw.prepare("SELECT value FROM data_meta WHERE key='reference_import_reservation'").get().value
  );
  assert.equal(reservation.revision, 'build-244-cache-2808');
  assert.equal(reservation.status, 'completed');
});

test('blocks legacy committed markers from silently rolling to a new revision', async () => {
  const oldRevision = 'build-243-cache-2807';
  const db = createD1({
    checkpoint: { schemaVersion: 1, revision: oldRevision, itemsIndex: 1, npcsIndex: 0, completedRows: 1 },
    reservation: { schemaVersion: 1, runId: 'legacy-run', revision: oldRevision, status: 'committed' },
  });
  const result = await executeNextReferenceImportBatch({
    db,
    revision: 'build-244-cache-2808',
    items: [item(50)],
    npcs: [],
    nowMs,
  });
  assert.equal(result.accepted, false);
  assert.ok(result.reasons.some(reason => reason.code === 'legacy_import_completion_unverified'));
  assert.equal(db.raw.prepare('SELECT count(*) AS n FROM osrs_items').get().n, 0);
});

test('blocks a budget record for a different day', async () => {
  const db = createD1();
  db.raw.prepare('UPDATE data_meta SET value=? WHERE key=?')
    .run(JSON.stringify({ day: '2026-12-31', writes: 0 }), 'd1_write_budget');
  const result = await executeNextReferenceImportBatch({
    db, revision, items: [item(1)], npcs: [], nowMs,
  });
  assert.equal(result.accepted, false);
  assert.ok(result.reasons.some(reason => reason.code === 'budget_day_mismatch'));
});
