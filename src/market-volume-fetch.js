import {
  joinLatestWithHourlyVolume,
  assessVolumeCoverage,
  buildHourlyHistoryRows,
} from './market-volume.js';
import { fetchJsonWithRetry } from './ingestion-fetch.js';

const DEFAULT_API = 'https://prices.runescape.wiki/api/v2/osrs';
const DEFAULT_USER_AGENT = 'OSRS Hub market intelligence (contact via OSRS Hub)';
const HOUR_MS = 60 * 60 * 1000;

/**
 * Fetch both documented market feeds without conflating their meanings.
 * Both reads use the shared bounded GET retry helper. fetchImpl and wait are
 * injectable so tests exercise retry and failure paths without network access.
 */
export async function fetchMarketSnapshot({
  fetchImpl = globalThis.fetch,
  apiBase = DEFAULT_API,
  userAgent = DEFAULT_USER_AGENT,
  now = Date.now(),
  minimumCoverage = 0.05,
  minimumItems = 100,
  retry = {},
  signal = retry.signal,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');
  if (typeof apiBase !== 'string' || apiBase.trim() === '') throw new TypeError('A non-empty API base URL is required.');

  const headers = { 'User-Agent': userAgent, Accept: 'application/json' };
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort(signal?.reason);
  if (signal?.aborted) {
    abortFromCaller();
  } else {
    signal?.addEventListener('abort', abortFromCaller, { once: true });
  }

  let latestResult;
  let hourlyResult;
  const feedOptions = {
    ...retry,
    fetchImpl,
    signal: controller.signal,
    headers: { ...headers, ...(retry.headers || {}) },
  };

  try {
    [latestResult, hourlyResult] = await Promise.all([
      fetchJsonWithRetry(`${apiBase}/latest`, feedOptions),
      fetchJsonWithRetry(`${apiBase}/1h`, feedOptions),
    ]);
  } catch (error) {
    // A failed feed invalidates the combined snapshot; stop its sibling fetch.
    if (!controller.signal.aborted) controller.abort(error);
    throw error;
  } finally {
    signal?.removeEventListener('abort', abortFromCaller);
  }

  const latest = latestResult.data;
  const hourly = hourlyResult.data;
  if (!latest?.data || typeof latest.data !== 'object' || Array.isArray(latest.data)) {
    throw new Error('OSRS Wiki /latest response has no valid item data.');
  }
  if (!hourly?.data || typeof hourly.data !== 'object' || Array.isArray(hourly.data)) {
    throw new Error('OSRS Wiki /1h response has no valid item data.');
  }

  const timestampValue = hourly.timestamp;
  if (timestampValue === null || timestampValue === undefined ||
      (typeof timestampValue === 'string' && timestampValue.trim() === '') ||
      typeof timestampValue === 'boolean') {
    throw new Error('OSRS Wiki /1h response has no valid timestamp.');
  }
  const timestampSeconds = Number(timestampValue);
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
    attempts: {
      latest: latestResult.attempts,
      hourly: hourlyResult.attempts,
    },
    source: 'OSRS Wiki Prices API v2 /latest + /1h',
  };
}
