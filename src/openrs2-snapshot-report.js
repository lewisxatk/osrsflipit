import { adaptOpenRs2EntitiesForReferenceImport } from './openrs2-entity-adapter.js';
import { measureReferenceDatasets } from './reference-snapshot-measure.js';
import { prepareReferenceImport } from './reference-import-prepare.js';
import { referenceImportTargets } from './reference-import-plan.js';

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function blocked(stage, reasons, sourceSelection = null) {
  return { accepted: false, status: 'blocked', stage, reasons, sourceSelection, report: null };
}

/** Build a metadata-only report from a completed isolated OpenRS2 decode. */
const DEFAULT_MAX_SOURCE_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

export function buildOpenRs2SnapshotReport({
  selection, databaseMeta, integrityCheck, foreignKeyViolations = [],
  entities, relations, decoderExitCode, upstreamCommit,
  nowMs = Date.now(),
  maxSourceAgeMs = DEFAULT_MAX_SOURCE_AGE_MS,
  maxFutureSkewMs = DEFAULT_MAX_FUTURE_SKEW_MS,
} = {}) {
  if (!isRecord(selection) || !isRecord(selection.revision) ||
      !isRecord(selection.selected) || typeof selection.generatedAt !== 'string') {
    return blocked('source_selection', [{ code: 'source_selection_invalid' }]);
  }

  const rejectedReasonCounts = {};
  for (const rejected of Array.isArray(selection.rejected) ? selection.rejected : []) {
    for (const reason of Array.isArray(rejected.reasons) ? rejected.reasons : []) {
      if (typeof reason.code === 'string') {
        rejectedReasonCounts[reason.code] = (rejectedReasonCounts[reason.code] ?? 0) + 1;
      }
    }
  }
  const sourceSelection = {
    revision: selection.revision,
    generatedAt: selection.generatedAt,
    rejectedCacheCount: Array.isArray(selection.rejected) ? selection.rejected.length : 0,
    rejectedReasonCounts,
  };

  if (!Number.isSafeInteger(nowMs) || !Number.isSafeInteger(maxSourceAgeMs) ||
      maxSourceAgeMs <= 0 || !Number.isSafeInteger(maxFutureSkewMs) || maxFutureSkewMs < 0) {
    return blocked('source_freshness', [{ code: 'source_freshness_config_invalid' }], sourceSelection);
  }
  const sourceTimestampMs = Date.parse(selection.generatedAt);
  if (!Number.isFinite(sourceTimestampMs)) {
    return blocked('source_freshness', [{ code: 'source_timestamp_invalid' }], sourceSelection);
  }
  const sourceAgeMs = nowMs - sourceTimestampMs;
  if (sourceAgeMs > maxSourceAgeMs) {
    return blocked('source_freshness', [{
      code: 'source_snapshot_stale',
      ageMs: sourceAgeMs,
      maxAgeMs: maxSourceAgeMs,
    }], sourceSelection);
  }
  if (sourceAgeMs < -maxFutureSkewMs) {
    return blocked('source_freshness', [{
      code: 'source_timestamp_in_future',
      futureSkewMs: -sourceAgeMs,
      maxFutureSkewMs,
    }], sourceSelection);
  }

  if (decoderExitCode !== 0) {
    return blocked('decoder_completion', [{ code: 'decoder_process_failed' }], sourceSelection);
  }
  if (!isRecord(databaseMeta) ||
      databaseMeta.cacheId !== String(selection.revision.id) ||
      databaseMeta.build !== String(selection.revision.build) ||
      databaseMeta.schema !== '6') {
    return blocked('decoder_revision', [{
      code: 'decoded_revision_mismatch',
      expected: selection.revision,
      actual: databaseMeta && { id: Number(databaseMeta.cacheId), build: Number(databaseMeta.build) },
    }], sourceSelection);
  }
  if (integrityCheck !== 'ok') {
    return blocked('database_integrity', [{ code: 'decoded_database_integrity_failed' }], sourceSelection);
  }
  if (!Array.isArray(foreignKeyViolations) || foreignKeyViolations.length !== 0) {
    return blocked('database_integrity', [{
      code: 'decoded_database_foreign_key_violations',
      count: Array.isArray(foreignKeyViolations) ? foreignKeyViolations.length : null,
    }], sourceSelection);
  }

  const adapted = adaptOpenRs2EntitiesForReferenceImport({ entities, relations });
  if (!adapted.accepted) return blocked('entity_adaptation', adapted.reasons, sourceSelection);

  let measurements;
  try {
    measurements = measureReferenceDatasets({ items: adapted.items, npcs: adapted.npcs });
  } catch (error) {
    return blocked('snapshot_measurement', [{
      code: 'snapshot_measurement_failed',
      message: error instanceof Error ? error.message : String(error),
    }], sourceSelection);
  }

  if (typeof upstreamCommit !== 'string' || !/^[a-f0-9]{40}$/i.test(upstreamCommit)) {
    return blocked('decoder_provenance', [{ code: 'upstream_commit_missing' }], sourceSelection);
  }

  const datasets = { items: adapted.items, npcs: adapted.npcs };
  const schemaColumns = {
    osrs_items: [...referenceImportTargets.items.columns],
    osrs_npcs: [...referenceImportTargets.npcs.columns],
  };
  const importPlans = {};
  for (const dataset of ['items', 'npcs']) {
    const prepared = prepareReferenceImport({
      source: 'openrs2-cache',
      revision: 'build-' + selection.revision.build + '-cache-' + selection.revision.id,
      generatedAt: selection.generatedAt,
      sourceComplete: true,
      datasets,
      requiredDatasets: ['items', 'npcs'],
      dataset,
      schemaColumns,
      updatedAt: nowMs,
      batchSize: 100,
      maxRecords: 50_000,
      nowMs,
      maxAgeMs: maxSourceAgeMs,
      maxFutureSkewMs,
    });
    if (!prepared.accepted) {
      return blocked('import_preflight', [{
        dataset,
        stage: prepared.stage,
        reasons: prepared.reasons,
      }], sourceSelection);
    }
    importPlans[dataset] = {
      accepted: true,
      table: prepared.importPlan.table,
      recordCount: prepared.importPlan.recordCount,
      rowCount: prepared.importPlan.rows.length,
      chunkCount: prepared.importPlan.chunks.length,
      batchSize: prepared.importPlan.batchSize,
    };
  }

  const report = {
    schemaVersion: 1,
    source: 'openrs2-cache',
    sourceRevision: selection.revision,
    sourceGeneratedAt: selection.generatedAt,
    sourceSelection: {
      rejectedCacheCount: sourceSelection.rejectedCacheCount,
      rejectedReasonCounts,
    },
    sourceFreshness: {
      ageMs: sourceAgeMs,
      maxAgeMs: maxSourceAgeMs,
      accepted: true,
    },
    decoder: {
      repository: 'osrs-api/osrs-api',
      commit: upstreamCommit,
      completed: true,
      databaseIntegrity: integrityCheck,
      foreignKeyViolations: 0,
    },
    datasets: { items: measurements.items, npcs: measurements.npcs },
    importPreflight: {
      schemaSource: 'repository-migration-contract',
      liveD1SchemaVerified: false,
      datasets: importPlans,
    },
    counts: {
      items: adapted.itemCount,
      npcs: adapted.npcCount,
      relations: adapted.relationshipCount,
      sourceRelations: relations.length,
      excludedSentinelEntities: adapted.excludedSentinelEntities,
      excludedSentinelRelations: adapted.excludedSentinelRelations,
    },
    rawDataPublished: false,
  };

  return { accepted: true, status: 'ready_for_review', stage: 'complete', reasons: [], sourceSelection, report };
}
