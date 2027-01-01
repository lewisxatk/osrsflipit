import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchMarketSnapshot } from '../src/market-volume-fetch.js';

const now = 1700000000000;
const latest = { data: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [String(i + 1), { high: 100 + i, low: 90 + i }])) };
const hourly = { timestamp: now / 1000, data: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [String(i + 1), { avgHighPrice: 101 + i, avgLowPrice: 91 + i, highPriceVolume: 4, lowPriceVolume: 6 }])) };

function response(payload, ok = true, status = 200) {
  return { ok, status, json: async () => payload };
}

test('fetches /latest and /1h together and returns a joined, sufficiently covered snapshot', async () => {
  const calls = [];
  const result = await fetchMarketSnapshot({
    now,
    minimumItems: 100,
    minimumCoverage: 0.5,
    fetchImpl: async url => {
      calls.push(url);
      return url.endsWith('/latest') ? response(latest) : response(hourly);
    },
  });
  assert.equal(calls.length, 2);
  assert.ok(calls.some(url => url.endsWith('/latest')));
  assert.ok(calls.some(url => url.endsWith('/1h')));
  assert.equal(result.volumeSignalsAllowed, true);
  assert.equal(result.joined['1'].totalVolume, 10);
  assert.equal(result.historyRows.length, 120);
});

test('refuses to generate volume signals when feed coverage is below the threshold', async () => {
  const sparse = { ...hourly, data: { '1': hourly.data['1'] } };
  const result = await fetchMarketSnapshot({
    now,
    minimumItems: 10,
    minimumCoverage: 0.5,
    fetchImpl: async url => url.endsWith('/latest') ? response(latest) : response(sparse),
  });
  assert.equal(result.volumeSignalsAllowed, false);
  assert.equal(result.coverage.volumeItems, 1);
});

test('fails closed when the hourly feed is stale', async () => {
  const stale = { ...hourly, timestamp: (now - 3 * 60 * 60 * 1000) / 1000 };
  await assert.rejects(
    fetchMarketSnapshot({
      now,
      fetchImpl: async url => url.endsWith('/latest') ? response(latest) : response(stale),
    }),
    /volume data is stale/,
  );
});

test('does not continue when either upstream feed returns an HTTP error', async () => {
  await assert.rejects(
    fetchMarketSnapshot({
      now,
      fetchImpl: async url => url.endsWith('/latest') ? response(latest) : response({}, false, 503),
    }),
    /\/1h returned HTTP 503/,
  );
});

test('rejects malformed hourly responses before exposing a snapshot', async () => {
  await assert.rejects(
    fetchMarketSnapshot({
      now,
      fetchImpl: async url => url.endsWith('/latest') ? response(latest) : response({ data: [] }),
    }),
    /no valid item data/,
  );
});
