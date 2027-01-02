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
 * The caller must supply measurements computed from the actual canonical
 * dataset payloads. This function compares those measured counts and SHA-256
 * digests with the manifest; it does not hash or fetch payloads itself.
 * It never writes to D1 or grants import permission beyond these checks.
 */
export function evaluateReferenceSnapshot({
  manifest,
  actualDatasets,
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

  const measured = isRecord(actualDatasets) ? actualDatasets : null;
  if (!measured) reasons.push(issue('actual_datasets_invalid'));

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
    if (
      Number.isSafeInteger(maxFutureSkewMs) &&
      maxFutureSkewMs >= 0 &&
      snapshotAgeMs < -maxFutureSkewMs
    ) {
      reasons.push(issue('snapshot_from_future'));
    } else if (
      Number.isSafeInteger(maxAgeMs) &&
      maxAgeMs >= 0 &&
      snapshotAgeMs > maxAgeMs
    ) {
      reasons.push(issue('snapshot_stale'));
    }
  }

  const expected = isRecord(manifest.datasets) ? manifest.datasets : null;
  if (!expected) reasons.push(issue('datasets_manifest_invalid'));

  const datasetsChecked = [];
  if (Array.isArray(requiredDatasets)) {
    for (const rawName of requiredDatasets) {
      if (!nonEmptyString(rawName)) continue;
      const name = rawName.trim();
      const hasExpected = expected && Object.prototype.hasOwnProperty.call(expected, name);
      const hasMeasured = measured && Object.prototype.hasOwnProperty.call(measured, name);

      if (!hasExpected) reasons.push(issue('required_dataset_missing', name));
      if (!hasMeasured) reasons.push(issue('dataset_measurement_missing', name));
      if (!hasExpected || !hasMeasured) continue;

      const expectedEntry = expected[name];
      const measuredEntry = measured[name];
      if (!isRecord(expectedEntry)) {
        reasons.push(issue('dataset_entry_invalid', name));
        continue;
      }
      if (!isRecord(measuredEntry)) {
        reasons.push(issue('dataset_measurement_invalid', name));
        continue;
      }

      const expectedCountValid =
        Number.isSafeInteger(expectedEntry.recordCount) && expectedEntry.recordCount > 0;
      if (!expectedCountValid) {
        reasons.push(issue('dataset_record_count_invalid', name));
      }

      const measuredCountValid =
        Number.isSafeInteger(measuredEntry.recordCount) && measuredEntry.recordCount > 0;
      if (!measuredCountValid) {
        reasons.push(issue('dataset_measurement_count_invalid', name));
      } else if (expectedCountValid && measuredEntry.recordCount !== expectedEntry.recordCount) {
        reasons.push(issue('dataset_record_count_mismatch', name));
      }

      const expectedDigestValid =
        typeof expectedEntry.sha256 === 'string' && SHA256_HEX.test(expectedEntry.sha256);
      if (!expectedDigestValid) {
        reasons.push(issue('dataset_checksum_invalid', name));
      }

      const measuredDigestValid =
        typeof measuredEntry.sha256 === 'string' && SHA256_HEX.test(measuredEntry.sha256);
      if (!measuredDigestValid) {
        reasons.push(issue('dataset_measurement_checksum_invalid', name));
      } else if (
        expectedDigestValid &&
        measuredEntry.sha256.toLowerCase() !== expectedEntry.sha256.toLowerCase()
      ) {
        reasons.push(issue('dataset_checksum_mismatch', name));
      }

      if (
        expectedEntry.bytes !== undefined &&
        (!Number.isSafeInteger(expectedEntry.bytes) || expectedEntry.bytes <= 0)
      ) {
        reasons.push(issue('dataset_bytes_invalid', name));
      }

      datasetsChecked.push(name);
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
