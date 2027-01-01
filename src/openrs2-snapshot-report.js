import { adaptOpenRs2EntitiesForReferenceImport } from './openrs2-entity-adapter.js';
import { measureReferenceDatasets } from './reference-snapshot-measure.js';

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function blocked(stage, reasons, sourceSelection = null) {
  return { accepted: false, status: 'blocked', stage, reasons, sourceSelection, report: null };
}

/** Build a metadata-only report from a completed isolated OpenRS2 decode. */
export function buildOpenRs2SnapshotReport({
  selection, databaseMeta, integrityCheck, foreignKeyViolations = [],
  entities, relations, decoderExitCode, upstreamCommit,
} = {}) {
  if (!isRecord(selection) || !isRecord(selection.revision) ||
      !isRecord(selection.selected) || typeof selection.generatedAt !== 'string') {
    return blocked('source_selection', [{ code: 'source_selection_invalid' }]);
  }

  const sourceSelection = {
    revision: selection.revision,
    generatedAt: selection.generatedAt,
    rejectedCacheCount: Array.isArray(selection.rejected) ? selection.rejected.length : 0,
  };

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

  const report = {
    schemaVersion: 1,
    source: 'openrs2-cache',
    sourceRevision: selection.revision,
    sourceGeneratedAt: selection.generatedAt,
    decoder: {
      repository: 'osrs-api/osrs-api',
      commit: upstreamCommit,
      completed: true,
      databaseIntegrity: integrityCheck,
      foreignKeyViolations: 0,
    },
    datasets: { items: measurements.items, npcs: measurements.npcs },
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
