import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  readD1RowsWritten,
  aggregateD1WriteUsage,
  evaluateD1WriteBudget,
} from '../src/d1-write-budget.js';

test('reads exact D1 rows_written metadata, including index writes', () => {
  assert.equal(readD1RowsWritten({ meta: { rows_written: 3 } }), 3);
  assert.equal(readD1RowsWritten({ rowsWritten: 2 }), 2);
  assert.equal(readD1RowsWritten({ meta: { rows_written: 0 } }), 0);
});

test('keeps missing or malformed row counts unknown', () => {
  assert.equal(readD1RowsWritten({ meta: {} }), null);
  assert.equal(readD1RowsWritten({ meta: { rows_written: null } }), null);
  assert.equal(readD1RowsWritten({ meta: { rows_written: '4' } }), null);
  assert.equal(readD1RowsWritten({ meta: { rows_written: -1 } }), null);
});

test('aggregates fully observed batch metadata without undercounting index writes', () => {
  const usage = aggregateD1WriteUsage([
    { meta: { rows_written: 3 } },
    { meta: { rows_written: 10 } },
    { meta: { rows_written: 0 } },
  ]);
  assert.deepEqual(usage, {
    totalRowsWritten: 13,
    knownRowsWritten: 13,
    statementCount: 3,
    observedStatements: 3,
    unobservedStatements: 0,
    complete: true,
    overflowed: false,
  });
});

test('fails closed when the sum of valid D1 counters exceeds safe integer precision', () => {
  const usage = aggregateD1WriteUsage([
    { meta: { rows_written: Number.MAX_SAFE_INTEGER } },
    { meta: { rows_written: 1 } },
  ]);
  assert.equal(usage.totalRowsWritten, null);
  assert.equal(usage.knownRowsWritten, null);
  assert.equal(usage.complete, false);
  assert.equal(usage.overflowed, true);
  assert.equal(usage.observedStatements, 2);
  assert.equal(usage.unobservedStatements, 0);
});

test('does not turn a batch statement with missing metadata into zero writes', () => {
  const usage = aggregateD1WriteUsage([
    { meta: { rows_written: 5 } },
    { meta: {} },
  ]);
  assert.equal(usage.totalRowsWritten, null);
  assert.equal(usage.knownRowsWritten, 5);
  assert.equal(usage.complete, false);
  assert.equal(usage.unobservedStatements, 1);
});

test('allows planned writes only when projected usage stays at or below the soft ceiling', () => {
  assert.equal(evaluateD1WriteBudget({
    dailyRowsWritten: 20000,
    plannedRowsWritten: 5000,
    softLimit: 25000,
  }).allowed, true);
  assert.equal(evaluateD1WriteBudget({
    dailyRowsWritten: 20000,
    plannedRowsWritten: 5001,
    softLimit: 25000,
  }).allowed, false);
});

test('fails closed when accounting inputs are unknown or invalid', () => {
  assert.equal(evaluateD1WriteBudget({
    dailyRowsWritten: null,
    plannedRowsWritten: 10,
  }).allowed, false);
  assert.equal(evaluateD1WriteBudget({
    dailyRowsWritten: 20,
    plannedRowsWritten: -1,
  }).reason, 'missing_or_invalid_budget_input');
  assert.throws(() => aggregateD1WriteUsage(null), /must be an array/);
});

test('hourly history migration seeds the aligned 25,000-row writer soft ceiling', async () => {
  const initialMigration = await readFile(new URL('../migrations/0005_d1_safe_writer.sql', import.meta.url), 'utf8');
  const historyMigration = await readFile(new URL('../migrations/0006_overnight_price_history.sql', import.meta.url), 'utf8');
  for (const migration of [initialMigration, historyMigration]) {
    assert.match(migration, /"softLimit":25000/);
    assert.doesNotMatch(migration, /"softLimit":(?:7000|50000)/);
  }
});
