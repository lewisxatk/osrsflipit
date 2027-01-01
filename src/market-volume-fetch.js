import {
  joinLatestWithHourlyVolume,
  assessVolumeCoverage,
  buildHourlyHistoryRows,
} from './market-volume.js';

const DEFAULT_API = 'https://prices.runescape.wiki/api/v2/osrs';
const DEFAULT_USER_AGENT = 'OSRS Hub market intelligence (contact via OSRS Hub)';
const HOUR_MS = 60 * 60 * 1000;

/**
 * Fetch both documented market feeds without conflating their meanings.
 * fetchImpl is injectable so tests can exercise failures without network access.
 */
export async function fetchMarketSnapshot({
  fetchImpl = globalThis.fetch,
  apiBase = DEFAULT_API,
  userAgent = DEFAULT_USER_AGENT,
  now = Date.now(),
  minimumCoverage = 0.05,
  minimumItems = 100,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');

  const headers = { 'User-Agent': userAgent, Accept: 'application/json' };
  const [latestResponse, hourlyResponse] = await Promise.all([
    fetchImpl(`${apiBase}/latest`, { headers }),
    fetchImpl(`${apiBase}/1h`, { headers }),
  ]);

  if (!latestResponse?.ok) throw new Error(`OSRS Wiki /latest returned HTTP ${latestResponse?.status ?? 'unknown'}`);
  if (!hourlyResponse?.ok) throw new Error(`OSRS Wiki /1h returned HTTP ${hourlyResponse?.status ?? 'unknown'}`);

  const [latest, hourly] = await Promise.all([latestResponse.json(), hourlyResponse.json()]);
  if (!latest?.data || typeof latest.data !== 'object' || Array.isArray(latest.data)) {
    throw new Error('OSRS Wiki /latest response has no valid item data.');
  }
  if (!hourly?.data || typeof hourly.data !== 'object' || Array.isArray(hourly.data)) {
    throw new Error('OSRS Wiki /1h response has no valid item data.');
  }

  const timestampSeconds = Number(hourly.timestamp);
  if (!Number.isFinite(timestampSeconds) || timestampSeconds <= 0) {
    throw new Error('OSRS Wiki /1h response has no valid timestamp.');
  }

  const capturedAt = timestampSeconds * 1000;
  const ageMs = now - capturedAt;
  if (ageMs < -5 * 60 * 1000) throw new Error('OSRS Wiki /1h timestamp is unexpectedly in the future.');
  if (ageMs > 2 * HOUR_MS) throw new Error('OSRS Wiki /1h volume data is stale; refusing to generate volume signals.');

  const coverage = assessVolumeCoverage(latest, hourly, { minimumCoverage, minimumItems });
  const joined = joinLatestWithHourlyVolume(latest, hourly);
  const historyRows = buildHourlyHistoryRows(hourly);

  return {
    latest,
    hourly,
    joined,
    historyRows,
    coverage,
    capturedAt,
    ageMs: Math.max(0, ageMs),
    volumeSignalsAllowed: coverage.reliable,
    source: 'OSRS Wiki Prices API v2 /latest + /1h',
  };
}
