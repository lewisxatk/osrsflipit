import { measureReferenceDatasets } from './reference-snapshot-measure.js';
import { evaluateReferenceSnapshot } from './reference-snapshot-gate.js';
import { createReferenceImportPlan } from './reference-import-plan.js';

const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonEmptyString = value => typeof value === 'string' && value.trim().length > 0;
const CANONICAL_UTC_TIMESTAMP = /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$/;

function isCanonicalUtcTimestamp(value) {
  if (typeof value !== 'string' || !CANONICAL_UTC_TIMESTAMP.test(value)) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

/**
 * Construct a manifest from the exact dataset arrays supplied to the import
 * preparation step. The sourceComplete flag must come from the upstream
 * source's own completeness check; this helper cannot independently prove
 * upstream completeness.
 */
export function createReferenceSnapshotManifest({
  source,
  revision,
  generatedAt,
  sourceComplete,
  datasets,
} = {}) {
  if (!nonEmptyString(source)) {
    return { accepted: false, manifest: null, actualDatasets: null, reasons: [{ code: 'source_missing' }] };
  }
  if (!nonEmptyString(revision)) {
    return { accepted: false, manifest: null, actualDatasets: null, reasons: [{ code: 'source_revision_missing' }] };
  }
  if (sourceComplete !== true) {
    return { accepted: false, manifest: null, actualDatasets: null, reasons: [{ code: 'source_incomplete' }] };
  }
  if (!isCanonicalUtcTimestamp(generatedAt)) {
    return { accepted: false, manifest: null, actualDatasets: null, reasons: [{ code: 'generated_at_invalid' }] };
  }

  let actualDatasets;
  try {
    actualDatasets = measureReferenceDatasets(datasets);
  } catch (error) {
    return {
      accepted: false,
      manifest: null,
      actualDatasets: null,
      reasons: [{
        code: 'dataset_measurement_failed',
        message: error instanceof Error ? error.message : String(error),
      }],
    };
  }

  return {
    accepted: true,
    manifest: {
      source: source.trim(),
      revision: revision.trim(),
      generatedAt,
      complete: true,
      datasets: actualDatasets,
    },
    actualDatasets,
    reasons: [],
  };
}

/**
 * End-to-end write-free preparation for one item or NPC snapshot import.
 *
 * Order:
 *  1. Require the upstream source to explicitly report a complete snapshot.
 *  2. Measure all dataset arrays and create a manifest from those exact arrays.
 *  3. Run the freshness/completeness/count/checksum gate.
 *  4. Build the schema-aware review-only D1 import plan.
 *
 * This function does not connect to D1, generate SQL, or perform writes.
 */
export function prepareReferenceImport({
  source,
  revision,
  generatedAt,
  sourceComplete,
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
  const snapshot = createReferenceSnapshotManifest({
    source,
    revision,
    generatedAt,
    sourceComplete,
    datasets,
  });

  if (!snapshot.accepted) {
    return {
      accepted: false,
      status: 'blocked',
      stage: 'snapshot_manifest',
      reasons: snapshot.reasons,
      manifest: null,
      actualDatasets: null,
      snapshotCheck: null,
      importPlan: null,
    };
  }

  const snapshotCheck = evaluateReferenceSnapshot({
    manifest: snapshot.manifest,
    actualDatasets: snapshot.actualDatasets,
    requiredDatasets,
    nowMs,
    maxAgeMs,
    maxFutureSkewMs,
  });

  if (!snapshotCheck.accepted) {
    return {
      accepted: false,
      status: 'blocked',
      stage: 'snapshot_gate',
      reasons: snapshotCheck.reasons,
      manifest: snapshot.manifest,
      actualDatasets: snapshot.actualDatasets,
      snapshotCheck,
      importPlan: null,
    };
  }

  if (!Array.isArray(requiredDatasets) || !requiredDatasets.includes(dataset)) {
    return {
      accepted: false,
      status: 'blocked',
      stage: 'dataset_selection',
      reasons: [{ code: 'import_dataset_not_required', dataset }],
      manifest: snapshot.manifest,
      actualDatasets: snapshot.actualDatasets,
      snapshotCheck,
      importPlan: null,
    };
  }

  if (!isRecord(datasets) || !own(datasets, dataset)) {
    return {
      accepted: false,
      status: 'blocked',
      stage: 'dataset_selection',
      reasons: [{ code: 'import_dataset_missing', dataset }],
      manifest: snapshot.manifest,
      actualDatasets: snapshot.actualDatasets,
      snapshotCheck,
      importPlan: null,
    };
  }

  const importPlan = createReferenceImportPlan({
    dataset,
    records: datasets[dataset],
    schemaColumns,
    updatedAt,
    batchSize,
    maxRecords,
  });

  if (!importPlan.accepted) {
    return {
      accepted: false,
      status: 'blocked',
      stage: 'record_preflight',
      reasons: importPlan.reasons,
      manifest: snapshot.manifest,
      actualDatasets: snapshot.actualDatasets,
      snapshotCheck,
      importPlan,
    };
  }

  return {
    accepted: true,
    status: 'ready_for_review',
    stage: 'complete',
    reasons: [],
    manifest: snapshot.manifest,
    actualDatasets: snapshot.actualDatasets,
    snapshotCheck,
    importPlan,
  };
}
