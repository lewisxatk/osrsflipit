/**
 * OSRS Wiki Prices API volume adapter.
 *
 * /latest is the instant-price feed (high/low + transaction timestamps).
 * /1h is the aggregate feed (average prices + traded volume).
 * Keep the feeds separate and join by item ID; never infer volume from /latest.
 */

const finitePositive = value => {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};

const finiteNonNegative = value => {
  // Number(null) and Number('') are both zero; reject them as missing data.
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
};

function keyedData(payload) {
  const data = payload?.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  return data;
}

/**
 * Join a /latest response with a /1h response by item ID.
 * A complete total requires both buy-side and sell-side volume fields.
 * Missing values remain unknown, not zero (no trades).
 */
export function joinLatestWithHourlyVolume(latestPayload, hourlyPayload) {
  const latest = keyedData(latestPayload);
  const hourly = keyedData(hourlyPayload);
  const hourlyTimestamp = finiteNonNegative(hourlyPayload?.timestamp);
  const itemIds = new Set([...Object.keys(latest), ...Object.keys(hourly)]);
  const result = {};

  for (const rawId of itemIds) {
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0) continue;

    const instant = latest[rawId] || {};
    const aggregate = hourly[rawId] || {};
    const highVolume = finiteNonNegative(aggregate.highPriceVolume);
    const lowVolume = finiteNonNegative(aggregate.lowPriceVolume);
    const combinedVolume = highVolume !== null && lowVolume !== null
      ? highVolume + lowVolume
      : null;
    // Two individually finite values can still overflow when added.
    const volumeKnown = combinedVolume !== null && Number.isFinite(combinedVolume);

    result[String(id)] = {
      id,
      high: finitePositive(instant.high),
      highTime: finiteNonNegative(instant.highTime),
      low: finitePositive(instant.low),
      lowTime: finiteNonNegative(instant.lowTime),
      avgHighPrice: finitePositive(aggregate.avgHighPrice),
      avgLowPrice: finitePositive(aggregate.avgLowPrice),
      highPriceVolume: highVolume,
      lowPriceVolume: lowVolume,
      totalVolume: volumeKnown ? combinedVolume : null,
      volumeKnown,
      volumeTimestamp: hourlyTimestamp,
    };
  }

  return result;
}

/**
 * Produce quality metadata before allowing volume-dependent scoring/signals.
 * Coverage is measured against the latest-price item set, and only complete
 * high/low volume pairs count as covered.
 */
export function assessVolumeCoverage(latestPayload, hourlyPayload, options = {}) {
  const minimumCoverage = Number.isFinite(options.minimumCoverage)
    ? Math.max(0, Math.min(1, options.minimumCoverage))
    : 0.05;
  const minimumItems = Number.isSafeInteger(options.minimumItems)
    ? Math.max(1, options.minimumItems)
    : 100;

  const latest = keyedData(latestPayload);
  const hourly = keyedData(hourlyPayload);
  const latestIds = Object.keys(latest);
  const known = latestIds.filter(id => {
    const row = hourly[id];
    if (!row) return false;
    const highVolume = finiteNonNegative(row.highPriceVolume);
    const lowVolume = finiteNonNegative(row.lowPriceVolume);
    return highVolume !== null && lowVolume !== null &&
      Number.isFinite(highVolume + lowVolume);
  }).length;
  const denominator = latestIds.length;
  const coverage = denominator ? known / denominator : 0;

  return {
    latestItems: denominator,
    volumeItems: known,
    coverage,
    minimumCoverage,
    minimumItems,
    reliable: denominator > 0 && known >= minimumItems && coverage >= minimumCoverage,
  };
}

/**
 * Compute a volume-weighted traded price from the OSRS Wiki hourly sides.
 * A side with zero volume contributes nothing. A side with positive volume but
 * no valid average price makes the sample incomplete and must be rejected.
 */
export function volumeWeightedHourlyPrice({
  avgHighPrice,
  highPriceVolume,
  avgLowPrice,
  lowPriceVolume,
} = {}) {
  const highVolume = finiteNonNegative(highPriceVolume);
  const lowVolume = finiteNonNegative(lowPriceVolume);
  if (highVolume === null || lowVolume === null) return null;

  const totalVolume = highVolume + lowVolume;
  if (!Number.isFinite(totalVolume) || totalVolume <= 0) return null;

  const highPrice = finitePositive(avgHighPrice);
  const lowPrice = finitePositive(avgLowPrice);

  if (highVolume > 0 && highPrice === null) return null;
  if (lowVolume > 0 && lowPrice === null) return null;

  const weightedTotal =
    (highVolume > 0 ? highPrice * highVolume : 0) +
    (lowVolume > 0 ? lowPrice * lowVolume : 0);

  const result = weightedTotal / totalVolume;
  return Number.isFinite(result) && result > 0 ? result : null;
}

/**
 * Convert the current /1h aggregate into compact history rows.
 * API timestamps are Unix seconds; D1 captured_at uses milliseconds.
 * Price is volume-weighted across traded high/low sides. Rows with incomplete
 * volume pairs, zero total volume or unusable traded prices are omitted.
 */
export function buildHourlyHistoryRows(hourlyPayload, mapping = {}) {
  const data = keyedData(hourlyPayload);
  const timestampSeconds = finiteNonNegative(hourlyPayload?.timestamp);
  if (timestampSeconds === null || timestampSeconds <= 0) return [];

  const capturedAt = Math.trunc(timestampSeconds * 1000);
  // Use a 00-23 hour cycle in Europe/London, including British Summer Time.
  const localHour = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(capturedAt)));

  return Object.entries(data).flatMap(([rawId, aggregate]) => {
    const itemId = Number(rawId);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) return [];

    const highVolume = finiteNonNegative(aggregate?.highPriceVolume);
    const lowVolume = finiteNonNegative(aggregate?.lowPriceVolume);
    const price = volumeWeightedHourlyPrice({
      avgHighPrice: aggregate?.avgHighPrice,
      highPriceVolume: highVolume,
      avgLowPrice: aggregate?.avgLowPrice,
      lowPriceVolume: lowVolume,
    });

    if (price === null) return [];

    return [{
      capturedAt,
      itemId,
      price: Math.round(price),
      volume: highVolume + lowVolume,
      localHour,
      source: 'osrs-wiki-1h',
      name: mapping[itemId]?.name || mapping[String(itemId)]?.name || null,
    }];
  });
}
