import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchJsonSourceBatch } from '../src/ingestion-source-batch.js';

function response(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => payload,
  };
}

test('limits concurrent requests and preserves input ordering', async () => {
  let active = 0;
  let maximum = 0;
  const result = await fetchJsonSourceBatch([
    { key: 'a', url: 'https://example.test/a' },
    { key: 'b', url: 'https://example.test/b' },
    { key: 'c', url: 'https://example.test/c' },
    { key: 'd', url: 'https://example.test/d' },
  ], {
    maxConcurrent: 2,
    retry: { maxAttempts: 1 },
    fetchImpl: async url => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise(resolve => setTimeout(resolve, url.endsWith('/a') ? 20 : 5));
      active -= 1;
      return response(200, { url });
    },
  });

  assert.equal(maximum, 2);
  assert.deepEqual(result.results.map(item => item.key), ['a', 'b', 'c', 'd']);
  assert.equal(result.complete, true);
  assert.equal(result.successful, 4);
});

test('captures source failures but still processes independent sources', async () => {
  const result = await fetchJsonSourceBatch([
    { key: 'items', url: 'https://example.test/items' },
    { key: 'monsters', url: 'https://example.test/monsters' },
    { key: 'wiki', url: 'https://example.test/wiki', required: false },
  ], {
    maxConcurrent: 2,
    retry: { maxAttempts: 1 },
    fetchImpl: async url => {
      if (url.endsWith('/items')) return response(503, {});
      if (url.endsWith('/wiki')) return response(404, {});
      return response(200, { records: [1, 2] });
    },
  });

  assert.equal(result.complete, false);
  assert.deepEqual(result.failedRequired, ['items']);
  assert.deepEqual(result.failedOptional, ['wiki']);
  assert.equal(result.successful, 1);
  assert.equal(result.results[1].data.records.length, 2);
});

test('uses source-specific headers while retaining shared retry headers', async () => {
  let seen;
  await fetchJsonSourceBatch([{
    key: 'items',
    url: 'https://example.test/items',
    headers: { 'X-Source': 'osrsbox' },
  }], {
    retry: { maxAttempts: 1, headers: { 'X-Common': 'shared' } },
    fetchImpl: async (_url, init) => {
      seen = init.headers;
      return response(200, {});
    },
  });
  assert.equal(seen['X-Source'], 'osrsbox');
  assert.equal(seen['X-Common'], 'shared');
  assert.equal(seen.Accept, 'application/json');
});

test('rejects invalid concurrency, malformed sources and duplicate keys', async () => {
  await assert.rejects(fetchJsonSourceBatch([], { maxConcurrent: 0 }), /between 1 and 16/);
  await assert.rejects(fetchJsonSourceBatch([{ key: 'a' }]), /non-empty URL/);
  await assert.rejects(fetchJsonSourceBatch([
    { key: 'a', url: 'https://example.test/a' },
    { key: 'a', url: 'https://example.test/b' },
  ]), /Duplicate source key/);
});

test('empty source list is a successful empty batch', async () => {
  const result = await fetchJsonSourceBatch([]);
  assert.equal(result.complete, true);
  assert.equal(result.successful, 0);
  assert.deepEqual(result.results, []);
});

test('aborting a batch cancels active requests and prevents queued sources starting', async () => {
  const controller = new AbortController();
  const requested = [];
  const pending = fetchJsonSourceBatch([
    { key: 'a', url: 'https://example.test/a' },
    { key: 'b', url: 'https://example.test/b' },
    { key: 'c', url: 'https://example.test/c' },
    { key: 'd', url: 'https://example.test/d' },
  ], {
    maxConcurrent: 2,
    signal: controller.signal,
    retry: { maxAttempts: 1 },
    fetchImpl: async (url, init) => {
      requested.push(url);
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
    },
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requested.length, 2);
  controller.abort();

  await assert.rejects(pending, error => error.name === 'AbortError');
  assert.deepEqual(requested, [
    'https://example.test/a',
    'https://example.test/b',
  ]);
});

test('rejects an already-aborted batch before fetching any source', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  await assert.rejects(
    fetchJsonSourceBatch([{ key: 'a', url: 'https://example.test/a' }], {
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
