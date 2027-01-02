import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateOpenRs2ReferenceImport } from '../scripts/simulate-openrs2-import.mjs';

const items = () => Array.from({ length: 5 }, (_, index) => ({
  id: index + 1,
  name: 'Simulation item ' + (index + 1),
  cost: 100 + index,
  members: true,
  tradeable: true,
}));
const npcs = () => Array.from({ length: 3 }, (_, index) => ({
  id: 400 + index,
  name: 'Simulation NPC ' + (index + 1),
  combatLevel: 10 + index,
  hitpoints: 20 + index,
  attack: 5,
  strength: 5,
  defence: 5,
}));

test('simulates a multi-day import with checkpoints and enrichment preservation', async () => {
  const result = await simulateOpenRs2ReferenceImport({
    items: items(),
    npcs: npcs(),
    revision: 'build-243-cache-2807',
    nowMs: Date.parse('2027-01-02T12:00:00.000Z'),
    softLimit: 20,
    batchSize: 100,
    seedExistingEnrichmentCount: 2,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.counts, { items: 5, npcs: 3, total: 8 });
  assert.equal(result.batches, 3);
  assert.deepEqual(result.days.map(day => ({
    records: day.recordsImported,
    day: day.day,
    batches: day.batches,
  })), [
    { day: '2027-01-02', records: 4, batches: 1 },
    { day: '2027-01-03', records: 1, batches: 1 },
    { day: '2027-01-04', records: 3, batches: 1 },
  ]);
  assert.equal(result.enrichment.seededItems, 2);
  assert.equal(result.enrichment.preservedItems, 2);
  assert.equal(result.enrichment.seededNpcs, 2);
  assert.equal(result.enrichment.preservedNpcs, 2);
  assert.equal(result.liveD1Touched, false);
  assert.equal(result.rawDataPublished, false);
  assert.deepEqual(result.runLock, {
    status: 'completed',
    revision: 'build-243-cache-2807',
  });
  assert.equal(result.budget.totalEstimatedD1RowsWritten, result.budget.totalObservedD1RowsWritten);
});

test('rejects unsafe simulation options before creating a database', async () => {
  await assert.rejects(simulateOpenRs2ReferenceImport({
    items: items(), npcs: npcs(), revision: 'r1', softLimit: 25001,
  }), /Simulation options are invalid/);
});
