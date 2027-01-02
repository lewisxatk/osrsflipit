import { compareOpenRs2Revisions, selectLatestCompleteOpenRs2Cache } from './openrs2-cache.js';
import { prepareReferenceImport } from './reference-import-prepare.js';

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function blocked(stage, reasons, sourceSelection = null) {
  return {
    accepted: false,
    status: 'blocked',
    stage,
    reasons,
    sourceSelection,
    manifest: null,
    actualDatasets: null,
    snapshotCheck: null,
    importPlan: null,
  };
}

/**
 * Prepare an OpenRS2-backed import only when:
 * 1. caches.json contains a complete live English OSRS cache;
 * 2. the decoder output declares the exact selected { id, build } revision;
 * 3. the decoder explicitly reports successful completion of all required
 *    output families; and
 * 4. the canonical measurement, freshness, schema and record gates pass.
 *
 * decoderComplete is a trusted internal pipeline result, not something
 * inferred from OpenRS2 cache metadata. The upstream decoder must set it only
 * after every required family was fully decoded and emitted.
 *
 * This wrapper never fetches cache data, generates SQL or writes to D1.
 */
export function prepareOpenRs2ReferenceImport({
  caches,
  decodedRevision,
  decoderComplete,
  datasets,
  requiredDatasets,
  dataset,
  schemaColumns,
  updatedAt,
  batchSize = 100,
  maxRecords = 50_000,
  nowMs = Date.now(),
  maxAgeMs,
  maxFutureSkewMs = 5 * 60 * 1000,
} = {}) {
  const selection = selectLatestCompleteOpenRs2Cache(caches);
  const sourceSelection = {
    revision: selection.revision,
    generatedAt: selection.generatedAt,
    rejectedCacheCount: selection.rejected.length,
    rejected: selection.rejected,
  };

  if (!selection.selected) {
    return blocked('source_selection', selection.reasons, sourceSelection);
  }

  if (!isRecord(decodedRevision)) {
    return blocked('decode_revision', [{ code: 'decoded_revision_invalid' }], sourceSelection);
  }

  let sameRevision = false;
  try {
    sameRevision = compareOpenRs2Revisions(decodedRevision, selection.revision) === 0;
  } catch {
    sameRevision = false;
  }
  if (!sameRevision) {
    return blocked('decode_revision', [{
      code: 'decoded_revision_mismatch',
      expected: selection.revision,
      actual: decodedRevision,
    }], sourceSelection);
  }

  if (decoderComplete !== true) {
    return blocked('decoder_completion', [{
      code: 'decoder_incomplete',
    }], sourceSelection);
  }

  const revision = 'build-' + selection.revision.build + '-cache-' + selection.revision.id;
  const result = prepareReferenceImport({
    source: 'openrs2-cache',
    revision,
    generatedAt: selection.generatedAt,
    sourceComplete: true,
    datasets,
    requiredDatasets,
    dataset,
    schemaColumns,
    updatedAt,
    batchSize,
    maxRecords,
    nowMs,
    maxAgeMs,
    maxFutureSkewMs,
  });

  return {
    ...result,
    sourceSelection,
  };
}
