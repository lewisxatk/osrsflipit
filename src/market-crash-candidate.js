const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[middle];
  const lower = sorted[middle - 1];
  const upper = sorted[middle];
  return lower + (upper - lower) / 2;
};

function fail(reason, details = {}) {
  return { status: 'rejected', candidate: false, reason, ...details };
}

/**
 * Conservative market-drop candidate gate.
 *
 * This is a quality gate, not proof of manipulation or a guaranteed crash.
 * Thresholds are configurable and must be backtested before production use.
 * Observations must be supplied oldest-first and use milliseconds for time.
 */
export function evaluateMarketCrashCandidate(observations, options = {}) {
  if (!Array.isArray(observations)) {
    throw new TypeError('observations must be an array.');
  }

  const now = options.now ?? Date.now();
  const minimumObservations = options.minimumObservations ?? 6;
  const minimumSpanMs = options.minimumSpanMs ?? 3 * 60 * 60 * 1000;
  const maximumAgeMs = options.maximumAgeMs ?? 2 * 60 * 60 * 1000;
  const maximumGapMs = options.maximumGapMs ?? 2 * 60 * 60 * 1000;
  const minimumVolumeCoverage = options.minimumVolumeCoverage ?? 0.8;
  const minimumDropPct = options.minimumDropPct ?? 0.15;
  const minimumVolumeMultiple = options.minimumVolumeMultiple ?? 1.5;
  const baselineVolumeSamples = options.baselineVolumeSamples ?? 4;

  const integerOptions = [
    ['now', now, 1],
    ['minimumObservations', minimumObservations, 3],
    ['minimumSpanMs', minimumSpanMs, 1],
    ['maximumAgeMs', maximumAgeMs, 1],
    ['maximumGapMs', maximumGapMs, 1],
    ['baselineVolumeSamples', baselineVolumeSamples, 2],
  ];
  for (const [name, value, minimum] of integerOptions) {
    if (!Number.isSafeInteger(value) || value < minimum) {
      throw new RangeError(`${name} must be a safe integer of at least ${minimum}.`);
    }
  }
  if (!Number.isFinite(minimumVolumeCoverage) ||
      minimumVolumeCoverage < 0 || minimumVolumeCoverage > 1) {
    throw new RangeError('minimumVolumeCoverage must be between 0 and 1.');
  }
  if (!Number.isFinite(minimumDropPct) || minimumDropPct <= 0 || minimumDropPct >= 1) {
    throw new RangeError('minimumDropPct must be between 0 and 1.');
  }
  if (!Number.isFinite(minimumVolumeMultiple) || minimumVolumeMultiple <= 1) {
    throw new RangeError('minimumVolumeMultiple must be greater than 1.');
  }

  const rows = observations.map((row, index) => {
    if (!row || typeof row !== 'object') {
      throw new TypeError(`Observation ${index} must be an object.`);
    }
    if (!Number.isSafeInteger(row.capturedAt) || row.capturedAt <= 0) {
      throw new TypeError(`Observation ${index} requires a millisecond capturedAt timestamp.`);
    }
    if (!Number.isFinite(row.price) || row.price <= 0) {
      throw new TypeError(`Observation ${index} requires a positive finite price.`);
    }

    let volume = null;
    if (row.volumeKnown !== false && row.volume !== null && row.volume !== undefined &&
        typeof row.volume !== 'boolean' &&
        !(typeof row.volume === 'string' && row.volume.trim() === '')) {
      const parsed = Number(row.volume);
      if (Number.isFinite(parsed) && parsed >= 0) volume = parsed;
    }

    return {
      capturedAt: row.capturedAt,
      price: row.price,
      volume,
    };
  });

  if (rows.length < minimumObservations) {
    return fail('insufficient_observations', {
      observations: rows.length,
      minimumObservations,
    });
  }

  for (let index = 1; index < rows.length; index += 1) {
    if (rows[index].capturedAt <= rows[index - 1].capturedAt) {
      return fail('observations_not_strictly_chronological');
    }
  }

  const first = rows[0];
  const latest = rows[rows.length - 1];
  const spanMs = latest.capturedAt - first.capturedAt;
  if (spanMs < minimumSpanMs) {
    return fail('insufficient_history_span', { spanMs, minimumSpanMs });
  }

  const ageMs = now - latest.capturedAt;
  if (ageMs < -5 * 60 * 1000) {
    return fail('latest_observation_in_future', { ageMs });
  }
  if (ageMs > maximumAgeMs) {
    return fail('stale_observations', { ageMs, maximumAgeMs });
  }

  let largestGapMs = 0;
  for (let index = 1; index < rows.length; index += 1) {
    largestGapMs = Math.max(largestGapMs, rows[index].capturedAt - rows[index - 1].capturedAt);
  }
  if (largestGapMs > maximumGapMs) {
    return fail('history_gap_too_large', { largestGapMs, maximumGapMs });
  }

  const knownVolumes = rows.filter(row => row.volume !== null).length;
  const volumeCoverage = knownVolumes / rows.length;
  if (volumeCoverage < minimumVolumeCoverage) {
    return fail('insufficient_volume_coverage', {
      volumeCoverage,
      minimumVolumeCoverage,
    });
  }

  if (latest.volume === null || latest.volume <= 0) {
    return fail('latest_volume_missing_or_zero', { volumeCoverage });
  }

  const previous = rows[rows.length - 2];
  if (latest.price >= previous.price) {
    return fail('latest_price_not_falling', { volumeCoverage });
  }

  const priorRows = rows.slice(0, -1);
  const peakPrice = Math.max(...priorRows.map(row => row.price));
  const priceDifference = peakPrice - latest.price;
  const dropPct = Number.isFinite(priceDifference)
    ? priceDifference / peakPrice
    : 1 - latest.price / peakPrice;
  if (dropPct < minimumDropPct) {
    return fail('price_drop_below_threshold', {
      dropPct,
      minimumDropPct,
      volumeCoverage,
    });
  }

  const baselineVolumes = priorRows
    .map(row => row.volume)
    .filter(volume => volume !== null)
    .slice(-baselineVolumeSamples);

  if (baselineVolumes.length < baselineVolumeSamples) {
    return fail('insufficient_baseline_volume', {
      baselineVolumeSamples: baselineVolumes.length,
      requiredBaselineVolumeSamples: baselineVolumeSamples,
      volumeCoverage,
      dropPct,
    });
  }

  const baselineMedianVolume = median(baselineVolumes);
  if (baselineMedianVolume <= 0) {
    return fail('baseline_volume_not_meaningful', {
      baselineMedianVolume,
      volumeCoverage,
      dropPct,
    });
  }

  const volumeMultiple = latest.volume / baselineMedianVolume;
  if (!Number.isFinite(volumeMultiple)) {
    return fail('volume_multiple_not_finite', {
      volumeMultiple,
      baselineMedianVolume,
      dropPct,
      volumeCoverage,
    });
  }
  if (volumeMultiple < minimumVolumeMultiple) {
    return fail('volume_surge_below_threshold', {
      volumeMultiple,
      minimumVolumeMultiple,
      baselineMedianVolume,
      dropPct,
      volumeCoverage,
    });
  }

  return {
    status: 'candidate',
    candidate: true,
    reason: 'price_drop_with_confirming_volume',
    peakPrice,
    latestPrice: latest.price,
    dropPct,
    latestVolume: latest.volume,
    baselineMedianVolume,
    volumeMultiple,
    volumeCoverage,
    observations: rows.length,
    spanMs,
    ageMs,
    largestGapMs,
  };
}
