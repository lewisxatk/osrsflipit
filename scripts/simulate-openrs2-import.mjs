import { DatabaseSync } from 'node:sqlite';
import { executeNextReferenceImportBatch } from '../src/reference-import-executor.js';
import { createReferenceImportPlan, referenceImportTargets } from '../src/reference-import-plan.js';

const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

function createMemoryD1({ day, writes, softLimit }) {
  const raw = new DatabaseSync(':memory:');
  raw.exec([
    'CREATE TABLE data_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL)',
    'CREATE TABLE osrs_items (item_id INTEGER PRIMARY KEY, name TEXT, examine TEXT, members INTEGER, tradeable INTEGER, icon TEXT, value INTEGER, high_alch INTEGER, ge_limit INTEGER, stackable INTEGER, noted INTEGER, linked_id INTEGER, data_json TEXT, updated_at INTEGER)',
    'CREATE INDEX idx_osrs_items_tradeable ON osrs_items(tradeable)',
    'CREATE INDEX idx_osrs_items_name ON osrs_items(name)',
    'CREATE TABLE osrs_npcs (npc_id INTEGER PRIMARY KEY, name TEXT, combat_level INTEGER, hitpoints INTEGER, attack_level INTEGER, strength_level INTEGER, defence_level INTEGER, ranged_level INTEGER, magic_level INTEGER, attributes_json TEXT, data_json TEXT, updated_at INTEGER)',
    'CREATE INDEX idx_osrs_npcs_name ON osrs_npcs(name)',
  ].join(';\n'));

  const insertMeta = raw.prepare('INSERT INTO data_meta(key,value,updated_at) VALUES (?,?,?)');
  insertMeta.run('d1_write_budget', JSON.stringify({ day, writes }), 1);
  insertMeta.run('d1_writer_config', JSON.stringify({ softLimit }), 1);

  const counts = {
    items: raw.prepare('PRAGMA index_list(osrs_items)').all().length,
    npcs: raw.prepare('PRAGMA index_list(osrs_npcs)').all().length,
    meta: raw.prepare('PRAGMA index_list(data_meta)').all().length,
  };

  const binding = {
    prepare(sql) {
      return {
        all(...values) {
          return { results: raw.prepare(sql).all(...values) };
        },
        run(...values) {
          return raw.prepare(sql).run(...values);
        },
        bind(...values) {
          return {
            sql,
            values,
            all() {
              return { results: raw.prepare(sql).all(...values) };
            },
            run() {
              return raw.prepare(sql).run(...values);
            },
          };
        },
      };
    },
    async batch(statements) {
      raw.exec('BEGIN');
      try {
        const results = statements.map(statement => {
          const result = statement.run();
          const changes = Number(result.changes);
          let rowsPerChangedRow;
          if (statement.sql.includes('INSERT INTO osrs_items')) {
            rowsPerChangedRow = 1 + counts.items;
          } else if (statement.sql.includes('INSERT INTO osrs_npcs')) {
            rowsPerChangedRow = 1 + counts.npcs;
          } else if (statement.sql.includes('data_meta')) {
            rowsPerChangedRow = 1 + counts.meta;
          } else {
            throw new Error('Unrecognised write statement in import simulation.');
          }
          return { meta: { changes, rows_written: changes * rowsPerChangedRow } };
        });
        raw.exec('COMMIT');
        return results;
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    },
  };

  return { binding, raw, indexCounts: counts };
}

function buildPlan(dataset, records, updatedAt) {
  const target = referenceImportTargets[dataset];
  const result = createReferenceImportPlan({
    dataset,
    records,
    schemaColumns: { [target.table]: [...target.columns] },
    updatedAt,
    batchSize: 100,
    maxRecords: 50_000,
  });
  if (!result.accepted) {
    throw new Error('Simulation ' + dataset + ' preflight failed: ' + JSON.stringify(result.reasons));
  }
  return result;
}

function seedEnrichment(raw, itemPlan, npcPlan, count, updatedAt) {
  const seededItems = [];
  const seededNpcs = [];

  const itemRows = itemPlan.rows
    .filter(row => row.icon === null && row.high_alch === null && row.ge_limit === null)
    .slice(0, count);
  for (const row of itemRows) {
    const data = JSON.parse(row.data_json);
    const existing = {
      ...row,
      icon: 'simulation-existing-icon.png',
      high_alch: 777,
      ge_limit: 12345,
      data_json: JSON.stringify({
        ...data,
        lowalch: 518,
        highalch: 777,
        limit: 12345,
        icon: 'simulation-existing-icon.png',
        simulationLegacyEnrichment: true,
      }),
      updated_at: updatedAt - 1,
    };
    const columns = [...referenceImportTargets.items.columns];
    const sql = 'INSERT INTO osrs_items (' + columns.join(',') + ') VALUES (' +
      columns.map(() => '?').join(',') + ')';
    raw.prepare(sql).run(...columns.map(column => existing[column]));
    seededItems.push(row.item_id);
  }

  const npcRows = npcPlan.rows
    .filter(row => row.attributes_json === null)
    .slice(0, count);
  for (const row of npcRows) {
    const existing = {
      ...row,
      attributes_json: JSON.stringify({ simulation: true, slayer: true }),
      updated_at: updatedAt - 1,
    };
    const columns = [...referenceImportTargets.npcs.columns];
    const sql = 'INSERT INTO osrs_npcs (' + columns.join(',') + ') VALUES (' +
      columns.map(() => '?').join(',') + ')';
    raw.prepare(sql).run(...columns.map(column => existing[column]));
    seededNpcs.push(row.npc_id);
  }

  return { seededItems, seededNpcs };
}

/**
 * Rehearse a complete import against ephemeral SQLite using the same planner,
 * merge, D1 statement batch, budget reservation and checkpoint code as the
 * test-only execution path. No Cloudflare request or live D1 binding is used.
 * The return value contains aggregate metadata only, never imported records.
 */
export async function simulateOpenRs2ReferenceImport({
  items,
  npcs,
  revision,
  nowMs = Date.now(),
  initialDailyWrites = 0,
  softLimit = 25_000,
  batchSize = 100,
  seedExistingEnrichmentCount = 25,
  maxDays = 14,
} = {}) {
  if (!Array.isArray(items) || items.length === 0 ||
      !Array.isArray(npcs) || npcs.length === 0) {
    throw new TypeError('Simulation requires non-empty item and NPC arrays.');
  }
  if (typeof revision !== 'string' || revision.trim() === '') {
    throw new TypeError('A non-empty source revision is required.');
  }
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0 ||
      !Number.isSafeInteger(initialDailyWrites) || initialDailyWrites < 0 ||
      !Number.isSafeInteger(softLimit) || softLimit <= 0 || softLimit > 25_000 ||
      !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100 ||
      !Number.isSafeInteger(seedExistingEnrichmentCount) || seedExistingEnrichmentCount < 0 ||
      !Number.isSafeInteger(maxDays) || maxDays < 1 || maxDays > 31) {
    throw new RangeError('Simulation options are invalid.');
  }

  const itemPlan = buildPlan('items', items, nowMs);
  const npcPlan = buildPlan('npcs', npcs, nowMs);
  const startDay = new Date(nowMs).toISOString().slice(0, 10);
  const { binding, raw, indexCounts } = createMemoryD1({
    day: startDay,
    writes: initialDailyWrites,
    softLimit,
  });
  const seeded = seedEnrichment(raw, itemPlan, npcPlan, seedExistingEnrichmentCount, nowMs);
  const days = new Map();
  let currentDay = startDay;
  let currentNowMs = nowMs;
  let batches = 0;
  let importedRecords = 0;
  let estimatedD1RowsWritten = 0;
  let observedD1RowsWritten = 0;
  let usageObservedForAllBatches = true;
  const maxBatches = Math.ceil((items.length + npcs.length) / batchSize) + 20;

  try {
    for (let attempt = 0; attempt < maxBatches; attempt += 1) {
      const result = await executeNextReferenceImportBatch({
        db: binding,
        revision,
        items: itemPlan.rows,
        npcs: npcPlan.rows,
        nowMs: currentNowMs,
        batchSize,
      });

      if (!result.accepted) {
        throw new Error('Simulation stopped at ' + result.status + ': ' + JSON.stringify(result));
      }
      if (result.status === 'complete') break;

      if (result.status === 'paused_budget') {
        const nextDayMs = Date.parse(currentDay + 'T00:00:00.000Z') + 24 * 60 * 60 * 1000;
        currentDay = new Date(nextDayMs).toISOString().slice(0, 10);
        currentNowMs = nextDayMs + 12 * 60 * 60 * 1000;
        raw.prepare('UPDATE data_meta SET value=?, updated_at=? WHERE key=?')
          .run(JSON.stringify({ day: currentDay, writes: 0 }), currentNowMs, 'd1_write_budget');
        if (days.size >= maxDays) throw new Error('Simulation exceeded maximum day count.');
        continue;
      }

      if (result.status !== 'batch_committed' && result.status !== 'committed_reconciled') {
        throw new Error('Simulation returned unexpected status: ' + result.status);
      }
      if (result.status === 'committed_reconciled') usageObservedForAllBatches = false;

      const day = days.get(currentDay) ?? {
        day: currentDay,
        batches: 0,
        recordsImported: 0,
        estimatedD1RowsWritten: 0,
        observedD1RowsWritten: 0,
      };
      const records = result.recordsImported ?? result.rowsWritten ?? 0;
      day.batches += 1;
      day.recordsImported += records;
      day.estimatedD1RowsWritten += result.estimatedD1RowsWritten ?? 0;
      if (result.actualD1RowsWritten === null || result.actualD1RowsWritten === undefined) {
        usageObservedForAllBatches = false;
      } else {
        day.observedD1RowsWritten += result.actualD1RowsWritten;
        observedD1RowsWritten += result.actualD1RowsWritten;
      }
      days.set(currentDay, day);

      batches += 1;
      importedRecords += records;
      estimatedD1RowsWritten += result.estimatedD1RowsWritten ?? 0;
      if (result.remainingRows === 0) break;
    }

    const itemCount = Number(raw.prepare('SELECT count(*) AS count FROM osrs_items').get().count);
    const npcCount = Number(raw.prepare('SELECT count(*) AS count FROM osrs_npcs').get().count);
    if (itemCount !== itemPlan.recordCount || npcCount !== npcPlan.recordCount ||
        importedRecords !== itemPlan.recordCount + npcPlan.recordCount) {
      throw new Error('Simulation record counts do not reconcile.');
    }

    let preservedItems = 0;
    for (const id of seeded.seededItems) {
      const row = raw.prepare(
        'SELECT icon, high_alch, ge_limit, data_json FROM osrs_items WHERE item_id=?'
      ).get(id);
      const data = JSON.parse(String(row.data_json));
      if (row.icon === 'simulation-existing-icon.png' && row.high_alch === 777 &&
          row.ge_limit === 12345 && data.lowalch === 518 &&
          data.highalch === 777 && data.limit === 12345 &&
          data.simulationLegacyEnrichment === true) preservedItems += 1;
    }

    let preservedNpcs = 0;
    for (const id of seeded.seededNpcs) {
      const row = raw.prepare('SELECT attributes_json FROM osrs_npcs WHERE npc_id=?').get(id);
      if (JSON.parse(String(row.attributes_json)).simulation === true) preservedNpcs += 1;
    }
    if (preservedItems !== seeded.seededItems.length ||
        preservedNpcs !== seeded.seededNpcs.length) {
      throw new Error('Simulation did not preserve seeded existing enrichment.');
    }

    const finalBudget = JSON.parse(
      raw.prepare('SELECT value FROM data_meta WHERE key=?').get('d1_write_budget').value
    );
    const finalReservation = JSON.parse(
      raw.prepare('SELECT value FROM data_meta WHERE key=?').get('reference_import_reservation').value
    );
    if (finalReservation.status !== 'completed' || finalReservation.revision !== revision) {
      throw new Error('Simulation did not complete and release the source-revision lock.');
    }
    const dailySchedule = [...days.values()].sort((left, right) => left.day.localeCompare(right.day));
    const scheduleRows = dailySchedule.reduce((sum, day) => sum + day.recordsImported, 0);
    const scheduleWrites = dailySchedule.reduce((sum, day) => sum + day.estimatedD1RowsWritten, 0);
    if (scheduleRows !== importedRecords || scheduleWrites !== estimatedD1RowsWritten) {
      throw new Error('Simulation daily schedule does not reconcile.');
    }

    return {
      accepted: true,
      status: 'complete',
      revision,
      counts: { items: itemCount, npcs: npcCount, total: itemCount + npcCount },
      batches,
      days: dailySchedule,
      budget: {
        initialDailyWrites,
        softLimit,
        totalEstimatedD1RowsWritten: estimatedD1RowsWritten,
        totalObservedD1RowsWritten: observedD1RowsWritten,
        actualUsageObservedForAllBatches: usageObservedForAllBatches,
        finalDay: finalBudget.day,
        finalDayWrites: finalBudget.writes,
      },
      indexCounts,
      runLock: {
        status: finalReservation.status,
        revision: finalReservation.revision,
      },
      enrichment: {
        seededItems: seeded.seededItems.length,
        preservedItems,
        seededNpcs: seeded.seededNpcs.length,
        preservedNpcs,
      },
      liveD1Touched: false,
      rawDataPublished: false,
    };
  } finally {
    raw.close();
  }
}
