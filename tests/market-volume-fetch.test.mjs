import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchMarketSnapshot } from '../src/market-volume-fetch.js';

const now = 1700000000000;
const latest = { data: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [String(i + 1), { high: 100 + i, low: 90 + i }])) };
const hourly = { timestamp: now / 1000, data: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [String(i + 1), { avgHighPrice: 101 + i, avgLowPrice: 91 + i, highPriceVolume: 4, lowPriceVolume: 6 }])) };

function response(payload, ok = true, status = 200) {
  return {
    ok,
    status,
    headers: { get: () => null },
    json: async () => payload,
  };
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
  assert.deepEqual(result.attempts, { latest: 1, hourly: 1 });
});

test('uses bounded retry for a transient hourly-feed error', async () => {
  let hourlyCalls = 0;
  const waits = [];
  const result = await fetchMarketSnapshot({
    now,
    retry: {
      maxAttempts: 2,
      baseDelayMs: 50,
      maxDelayMs: 100,
      wait: async ms => waits.push(ms),
    },
    fetchImpl: async url => {
      if (url.endsWith('/latest')) return response(latest);
      hourlyCalls += 1;
      return hourlyCalls === 1
        ? response({}, false, 503)
        : response(hourly);
    },
  });

  assert.equal(hourlyCalls, 2);
  assert.deepEqual(waits, [50]);
  assert.equal(result.attempts.hourly, 2);
  assert.equal(result.volumeSignalsAllowed, true);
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

test('does not continue when an upstream feed returns a non-retryable HTTP error', async () => {
  let calls = 0;
  await assert.rejects(
    fetchMarketSnapshot({
      now,
      retry: { maxAttempts: 3, wait: async () => assert.fail('404 must not be retried') },
      fetchImpl: async url => {
        if (url.endsWith('/latest')) return response(latest);
        calls += 1;
        return response({}, false, 404);
      },
    }),
    /HTTP 404/,
  );
  assert.equal(calls, 1);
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

test('rejects null hourly timestamps instead of coercing them to zero', async () => {
  await assert.rejects(
    fetchMarketSnapshot({
      now,
      fetchImpl: async url => url.endsWith('/latest') ? response(latest) : response({ timestamp: null, data: hourly.data }),
    }),
    /no valid timestamp/,
  );
});


test('propagates caller cancellation to both market feeds', async () => {
  const controller = new AbortController();
  const requested = [];
  const pending = fetchMarketSnapshot({
    now,
    signal: controller.signal,
    retry: { maxAttempts: 2 },
    fetchImpl: async (url, init) => {
      requested.push(url);
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
    },
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requested.length, 2);
  controller.abort();
  await assert.rejects(pending, error => error.name === 'AbortError');
  assert.deepEqual(requested.sort(), [
    'https://prices.runescape.wiki/api/v2/osrs/1h',
    'https://prices.runescape.wiki/api/v2/osrs/latest',
  ]);
});

test('cancels the sibling market feed when either feed fails', async () => {
  let siblingAborted = false;
  await assert.rejects(
    fetchMarketSnapshot({
      now,
      retry: { maxAttempts: 1 },
      fetchImpl: async (url, init) => {
        if (url.endsWith('/latest')) return response({}, false, 404);
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            siblingAborted = true;
            reject(init.signal.reason);
          }, { once: true });
        });
      },
    }),
    /HTTP 404/,
  );
  assert.equal(siblingAborted, true);
});
