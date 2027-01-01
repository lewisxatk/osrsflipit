import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchJsonWithRetry } from '../src/ingestion-fetch.js';

function response(status, payload, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => headers[name.toLowerCase()] ?? null },
    json: async () => {
      if (payload instanceof Error) throw payload;
      return payload;
    },
  };
}

test('retries transient HTTP failures with bounded exponential backoff', async () => {
  const delays = [];
  let calls = 0;
  const result = await fetchJsonWithRetry('https://example.test/data', {
    baseDelayMs: 100,
    maxDelayMs: 500,
    wait: async ms => delays.push(ms),
    fetchImpl: async (_url, init) => {
      calls += 1;
      assert.equal(init.method, 'GET');
      return calls === 1 ? response(503, {}) : response(200, { ok: true });
    },
  });

  assert.deepEqual(result, { data: { ok: true }, status: 200, attempts: 2 });
  assert.equal(calls, 2);
  assert.deepEqual(delays, [100]);
});

test('honours Retry-After seconds without retrying before the requested interval', async () => {
  const delays = [];
  let calls = 0;
  const result = await fetchJsonWithRetry('https://example.test/data', {
    baseDelayMs: 100,
    maxDelayMs: 500,
    now: () => 1_700_000_000_000,
    wait: async ms => delays.push(ms),
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? response(429, {}, { 'retry-after': '2' })
        : response(200, { ok: true });
    },
  });

  assert.equal(result.attempts, 2);
  assert.deepEqual(delays, [2000]);
});

test('honours an HTTP-date Retry-After header', async () => {
  const delays = [];
  let calls = 0;
  const now = Date.UTC(2027, 0, 1, 12, 0, 0);
  await fetchJsonWithRetry('https://example.test/data', {
    now: () => now,
    baseDelayMs: 100,
    maxDelayMs: 500,
    wait: async ms => delays.push(ms),
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? response(503, {}, { 'retry-after': new Date(now + 3000).toUTCString() })
        : response(200, {});
    },
  });
  assert.deepEqual(delays, [3000]);
});

test('does not retry non-transient HTTP errors such as 404', async () => {
  let calls = 0;
  await assert.rejects(
    fetchJsonWithRetry('https://example.test/missing', {
      wait: async () => assert.fail('404 must not sleep or retry'),
      fetchImpl: async () => {
        calls += 1;
        return response(404, {});
      },
    }),
    /HTTP 404/,
  );
  assert.equal(calls, 1);
});

test('retries network errors and malformed JSON, then returns the valid response', async () => {
  let calls = 0;
  const result = await fetchJsonWithRetry('https://example.test/data', {
    baseDelayMs: 10,
    maxDelayMs: 20,
    wait: async () => {},
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) throw new Error('socket reset');
      if (calls === 2) return response(200, new SyntaxError('invalid JSON'));
      return response(200, { recovered: true });
    },
  });
  assert.equal(calls, 3);
  assert.deepEqual(result, { data: { recovered: true }, status: 200, attempts: 3 });
});

test('does not retry an aborted request', async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(
    fetchJsonWithRetry('https://example.test/data', {
      signal: controller.signal,
      fetchImpl: async (_url, init) => {
        calls += 1;
        assert.equal(init.signal, controller.signal);
        const error = new Error('request cancelled');
        error.name = 'AbortError';
        throw error;
      },
      wait: async () => assert.fail('aborted request must not retry'),
    }),
    error => error.name === 'AbortError',
  );
  assert.equal(calls, 1);
});

test('does not start a request when its signal is already aborted', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  await assert.rejects(
    fetchJsonWithRetry('https://example.test/data', {
      signal: controller.signal,
      fetchImpl: async () => {
        calls += 1;
        return response(200, {});
      },
    }),
    error => error.name === 'AbortError',
  );
  assert.equal(calls, 0);
});

test('cancels retry backoff immediately and never starts another attempt', async () => {
  const controller = new AbortController();
  let calls = 0;
  let releaseWait;
  let waitStartedResolve;
  const waitStarted = new Promise(resolve => { waitStartedResolve = resolve; });
  const pending = fetchJsonWithRetry('https://example.test/data', {
    signal: controller.signal,
    maxAttempts: 3,
    fetchImpl: async () => {
      calls += 1;
      return response(503, {});
    },
    wait: () => new Promise(resolve => {
      releaseWait = resolve;
      waitStartedResolve();
    }),
  });

  await waitStarted;
  controller.abort();
  await assert.rejects(pending, error => error.name === 'AbortError');
  releaseWait();
  assert.equal(calls, 1);
});

test('fails closed if Retry-After exceeds the configured wait ceiling', async () => {
  let calls = 0;
  await assert.rejects(
    fetchJsonWithRetry('https://example.test/data', {
      maxRetryAfterMs: 1000,
      fetchImpl: async () => {
        calls += 1;
        return response(429, {}, { 'retry-after': '5' });
      },
      wait: async () => assert.fail('must not retry earlier than Retry-After'),
    }),
    /exceeds the configured retry ceiling/,
  );
  assert.equal(calls, 1);
});

test('validates retry bounds and requires a URL', async () => {
  await assert.rejects(fetchJsonWithRetry(''), /URL is required/);
  await assert.rejects(
    fetchJsonWithRetry('https://example.test', { maxAttempts: 9 }),
    /between 1 and 8/,
  );
});
