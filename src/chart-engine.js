/**
 * Normalize observed Grand Exchange history without inventing samples.
 * Input timestamps are milliseconds. Invalid/non-positive prices become null,
 * timestamps are sorted and duplicate timestamps resolve to the last record.
 */
export function normalizeMarketHistory(rows) {
  if (!Array.isArray(rows)) return [];
  const byTimestamp = new Map();
  for (const row of rows) {
    const timestamp = Number(row?.timestamp);
    if (!Number.isFinite(timestamp) || timestamp <= 0) continue;
    const rawBuy = row?.buy == null ? null : Number(row.buy);
    const rawSell = row?.sell == null ? null : Number(row.sell);
    const rawVolume = row?.volume == null ? 0 : Number(row.volume);
    const buy = Number.isFinite(rawBuy) && rawBuy > 0 ? rawBuy : null;
    const sell = Number.isFinite(rawSell) && rawSell > 0 ? rawSell : null;
    const volume = Number.isFinite(rawVolume) && rawVolume >= 0 ? rawVolume : 0;
    if (buy == null && sell == null && volume === 0) continue;
    byTimestamp.set(timestamp, { timestamp, buy, sell, volume });
  }
  return [...byTimestamp.values()].sort((a, b) => a.timestamp - b.timestamp);
}

/** Return only observed values; never interpolate or carry prices forward. */
export function observedPriceAt(point, key) {
  if (!point || (key !== "buy" && key !== "sell")) return null;
  const value = point[key];
  return Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
}
