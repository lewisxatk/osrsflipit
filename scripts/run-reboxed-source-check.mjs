import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { adaptReboxedReferenceExports } from '../src/reboxed-reference-adapter.js';
import { prepareReferenceImport } from '../src/reference-import-prepare.js';
import { referenceImportTargets } from '../src/reference-import-plan.js';
import { simulateOpenRs2ReferenceImport } from './simulate-openrs2-import.mjs';

const ITEM_COMMIT = 'c8fe4879a7822448e7d9c187ff62311359413231';
const ITEM_COMMIT_DATE = '2026-12-19';
const ITEM_COMMIT_TIMESTAMP = '2026-12-19T23:00:11.000Z';
const MONSTER_COMMIT = '92ab427c3fbdc5ab03125d37ab8c1c00c3979245';
const MONSTER_COMMIT_DATE = '2027-01-01';
const MONSTER_COMMIT_TIMESTAMP = '2027-01-01T16:23:55.000Z';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

async function readPinnedExport(path, label, minimumBytes) {
  const absolutePath = resolve(path);
  const metadata = await stat(absolutePath);
  if (!metadata.isFile() || metadata.size < minimumBytes) {
    throw new Error(label + ' export is missing or implausibly small.');
  }
  const raw = await readFile(absolutePath, 'utf8');
  const sha256 = createHash('sha256').update(raw).digest('hex');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(label + ' export is not valid JSON: ' + (error instanceof Error ? error.message : String(error)));
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(label + ' export must be a keyed JSON object.');
  }
  return { parsed, bytes: metadata.size, sha256 };
}

function summarizeReasons(reasons) {
  const counts = {};
  for (const reason of reasons ?? []) {
    const code = typeof reason?.code === 'string' ? reason.code : 'unknown';
    counts[code] = (counts[code] ?? 0) + 1;
  }
  return { total: (reasons ?? []).length, counts, examples: (reasons ?? []).slice(0, 20) };
}

async function main() {
  const itemPath = process.env.REBOXED_ITEMS_PATH ?? '../reboxed-items/docs/items-complete.json';
  const monsterPath = process.env.REBOXED_MONSTERS_PATH ?? '../reboxed-monsters/docs/monsters-complete.json';
  const [itemsFile, monstersFile] = await Promise.all([
    readPinnedExport(itemPath, 'Items', 1_000_000),
    readPinnedExport(monsterPath, 'Monsters', 100_000),
  ]);

  const adapted = adaptReboxedReferenceExports({
    items: itemsFile.parsed,
    monsters: monstersFile.parsed,
    itemCommit: ITEM_COMMIT,
    itemCommitDate: ITEM_COMMIT_DATE,
    monsterCommit: MONSTER_COMMIT,
    monsterCommitDate: MONSTER_COMMIT_DATE,
  });
  if (!adapted.accepted) {
    throw new Error('Reboxed source adaptation blocked: ' + JSON.stringify(adapted.reasons));
  }

  const nowMs = Date.now();
  const generatedAt = new Date(Math.min(
    Date.parse(ITEM_COMMIT_TIMESTAMP),
    Date.parse(MONSTER_COMMIT_TIMESTAMP),
  )).toISOString();
  const revision = 'reboxed-items-' + ITEM_COMMIT.slice(0, 12) +
    '-monsters-' + MONSTER_COMMIT.slice(0, 12);
  const schemaColumns = {
    osrs_items: [...referenceImportTargets.items.columns],
    osrs_npcs: [...referenceImportTargets.npcs.columns],
  };
  const common = {
    source: 'reboxed-static-json',
    revision,
    generatedAt,
    sourceComplete: true,
    datasets: { items: adapted.items, npcs: adapted.npcs },
    requiredDatasets: ['items', 'npcs'],
    schemaColumns,
    updatedAt: nowMs,
    batchSize: 100,
    maxRecords: 50_000,
    nowMs,
    maxAgeMs: MAX_AGE_MS,
  };
  const preparedItems = prepareReferenceImport({ ...common, dataset: 'items' });
  const preparedNpcs = prepareReferenceImport({ ...common, dataset: 'npcs' });
  if (!preparedItems.accepted || !preparedNpcs.accepted) {
    throw new Error('Reboxed reference preflight failed: ' + JSON.stringify({
      items: summarizeReasons(preparedItems.reasons),
      npcs: summarizeReasons(preparedNpcs.reasons),
    }));
  }

  const simulation = await simulateOpenRs2ReferenceImport({
    items: adapted.items,
    npcs: adapted.npcs,
    revision,
    nowMs,
    initialDailyWrites: 0,
    softLimit: 25_000,
    batchSize: 100,
    seedExistingEnrichmentCount: 25,
    maxDays: 20,
  });
  if (!simulation.accepted || simulation.status !== 'complete' ||
      simulation.liveD1Touched !== false || simulation.rawDataPublished !== false) {
    throw new Error('Reboxed full import simulation failed: ' + JSON.stringify(simulation));
  }

  const report = {
    status: 'validated',
    source: 'RSPSApp/osrsreboxed-db',
    sourceCommits: {
      items: { sha: ITEM_COMMIT, date: ITEM_COMMIT_DATE, fileBytes: itemsFile.bytes, fileSha256: itemsFile.sha256 },
      monsters: { sha: MONSTER_COMMIT, date: MONSTER_COMMIT_DATE, fileBytes: monstersFile.bytes, fileSha256: monstersFile.sha256 },
    },
    datasets: adapted.metadata,
    sourceRole: {
      intendedUse: 'supplemental-enrichment-only',
      standaloneCoreReplacementRecommended: false,
      incompleteNpcRecordsRemainNonAuthoritative: true,
      rationale: 'The cache-derived pipeline remains the broad core source; Reboxed is Wiki-derived enrichment with substantial per-record incompleteness.',
    },
    importPreflight: {
      items: { accepted: true, recordCount: preparedItems.importPlan.recordCount, batchCount: preparedItems.importPlan.batchCount },
      npcs: { accepted: true, recordCount: preparedNpcs.importPlan.recordCount, batchCount: preparedNpcs.importPlan.batchCount },
      schemaSource: 'repository-migration-contract',
      liveD1SchemaVerified: false,
    },
    simulation: {
      scope: 'mechanical-importer-rehearsal-only-not-a-source-promotion',
      accepted: simulation.accepted,
      records: simulation.counts.total,
      items: simulation.counts.items,
      npcs: simulation.counts.npcs,
      batches: simulation.batches,
      simulatedDays: simulation.days.length,
      estimatedD1RowsWritten: simulation.budget.totalEstimatedD1RowsWritten,
      observedD1RowsWritten: simulation.budget.totalObservedD1RowsWritten,
      actualUsageObservedForAllBatches: simulation.budget.actualUsageObservedForAllBatches,
      preservedItemEnrichment: simulation.enrichment.preservedItems,
      seededItemEnrichment: simulation.enrichment.seededItems,
      preservedNpcEnrichment: simulation.enrichment.preservedNpcs,
      seededNpcEnrichment: simulation.enrichment.seededNpcs,
      runLock: simulation.runLock,
    },
    licensing: {
      reviewRequiredBeforeCommercialRedistribution: true,
      noRawRecordsPublished: true,
      note: 'This is a metadata-only validation of Wiki-derived exports; no public data artifact is created.',
    },
    liveD1Touched: false,
    rawDataPublished: false,
    generatedAt: new Date().toISOString(),
  };

  console.log('Reboxed reference source metadata-only validation report:');
  console.log(JSON.stringify(report, null, 2));
  console.log('No decoded/reference records were uploaded, committed or written to D1.');
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
