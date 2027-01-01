const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const SHA256_HEX = /^[a-f0-9]{64}$/i;

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonEmptyString = value => typeof value === 'string' && value.trim().length > 0;

function issue(code, dataset) {
  return dataset ? { code, dataset } : { code };
}

/**
 * Fail-closed acceptance gate for a generated reference-data snapshot.
 *
 * This helper does not fetch data, write to D1, or infer source freshness.
 * Callers must supply an explicit maxAgeMs and the datasets required by the
 * import being attempted. Each required dataset must carry a positive
 * recordCount and a SHA-256 digest of its canonical serialized payload.
 */
export function evaluateReferenceSnapshot({
  manifest,
  requiredDatasets,
  nowMs = Date.now(),
  maxAgeMs,
  maxFutureSkewMs = 5 * 60 * 1000,
} = {}) {
  const reasons = [];

  if (!Array.isArray(requiredDatasets) || requiredDatasets.length === 0) {
    reasons.push(issue('required_datasets_invalid'));
  } else {
    const seen = new Set();
    for (const dataset of requiredDatasets) {
      if (!nonEmptyString(dataset)) {
        reasons.push(issue('required_dataset_name_invalid'));
        continue;
      }
      const name = dataset.trim();
      if (seen.has(name)) reasons.push(issue('required_dataset_duplicated', name));
      seen.add(name);
    }
  }

  if (!Number.isSafeInteger(nowMs) || nowMs < 0) {
    reasons.push(issue('now_ms_invalid'));
  }
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0) {
    reasons.push(issue('max_age_ms_invalid'));
  }
  if (!Number.isSafeInteger(maxFutureSkewMs) || maxFutureSkewMs < 0) {
    reasons.push(issue('max_future_skew_ms_invalid'));
  }

  if (!isRecord(manifest)) {
    reasons.push(issue('manifest_invalid'));
    return {
      accepted: false,
      reasons,
      snapshotAgeMs: null,
      source: null,
      revision: null,
      generatedAt: null,
      datasetsChecked: [],
    };
  }

  const source = nonEmptyString(manifest.source) ? manifest.source.trim() : null;
  const revision = nonEmptyString(manifest.revision) ? manifest.revision.trim() : null;
  if (!source) reasons.push(issue('source_missing'));
  if (!revision) reasons.push(issue('source_revision_missing'));
  if (manifest.complete !== true) reasons.push(issue('snapshot_incomplete'));

  let generatedAtMs = null;
  if (
    typeof manifest.generatedAt !== 'string' ||
    !ISO_TIMESTAMP.test(manifest.generatedAt) ||
    !Number.isFinite(Date.parse(manifest.generatedAt)) ||
    new Date(Date.parse(manifest.generatedAt)).toISOString() !== manifest.generatedAt
  ) {
    reasons.push(issue('generated_at_invalid'));
  } else {
    generatedAtMs = Date.parse(manifest.generatedAt);
  }

  let snapshotAgeMs = null;
  if (generatedAtMs !== null && Number.isSafeInteger(nowMs) && nowMs >= 0) {
    snapshotAgeMs = nowMs - generatedAtMs;
    if (snapshotAgeMs < -maxFutureSkewMs) {
      reasons.push(issue('snapshot_from_future'));
    } else if (
      Number.isSafeInteger(maxAgeMs) &&
      maxAgeMs >= 0 &&
      snapshotAgeMs > maxAgeMs
    ) {
      reasons.push(issue('snapshot_stale'));
    }
  }

  const datasets = isRecord(manifest.datasets) ? manifest.datasets : null;
  if (!datasets) reasons.push(issue('datasets_manifest_invalid'));

  const datasetsChecked = [];
  if (Array.isArray(requiredDatasets)) {
    for (const rawName of requiredDatasets) {
      if (!nonEmptyString(rawName)) continue;
      const name = rawName.trim();
      if (datasets && Object.prototype.hasOwnProperty.call(datasets, name)) {
        const entry = datasets[name];
        if (!isRecord(entry)) {
          reasons.push(issue('dataset_entry_invalid', name));
          continue;
        }

        if (!Number.isSafeInteger(entry.recordCount) || entry.recordCount <= 0) {
          reasons.push(issue('dataset_record_count_invalid', name));
        }
        if (typeof entry.sha256 !== 'string' || !SHA256_HEX.test(entry.sha256)) {
          reasons.push(issue('dataset_checksum_invalid', name));
        }
        if (
          entry.bytes !== undefined &&
          (!Number.isSafeInteger(entry.bytes) || entry.bytes <= 0)
        ) {
          reasons.push(issue('dataset_bytes_invalid', name));
        }

        datasetsChecked.push(name);
      } else {
        reasons.push(issue('required_dataset_missing', name));
      }
    }
  }

  return {
    accepted: reasons.length === 0,
    reasons,
    snapshotAgeMs,
    source,
    revision,
    generatedAt: generatedAtMs === null ? null : new Date(generatedAtMs).toISOString(),
    datasetsChecked,
  };
}
