import { fetchJsonWithRetry } from './ingestion-fetch.js';

/**
 * Fetch independent read-only JSON sources with bounded concurrency.
 *
 * Results retain input ordering even when requests complete out of order.
 * A source failure is captured per source so healthy sources can still finish;
 * callers must inspect failedRequired before committing cursor or DB changes.
 */
export async function fetchJsonSourceBatch(sources, options = {}) {
  const {
    maxConcurrent = 2,
    fetchImpl = globalThis.fetch,
    retry = {},
  } = options;

  if (!Array.isArray(sources)) throw new TypeError('sources must be an array.');
  if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 16) {
    throw new RangeError('maxConcurrent must be an integer between 1 and 16.');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');

  const keys = new Set();
  for (const source of sources) {
    if (!source || typeof source.key !== 'string' || source.key.trim() === '') {
      throw new TypeError('Every source requires a non-empty key.');
    }
    if (typeof source.url !== 'string' || source.url.trim() === '') {
      throw new TypeError(`Source "${source.key}" requires a non-empty URL.`);
    }
    if (keys.has(source.key)) throw new Error(`Duplicate source key: ${source.key}`);
    keys.add(source.key);
  }

  const results = new Array(sources.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < sources.length) {
      const index = nextIndex;
      nextIndex += 1;
      const source = sources[index];
      const required = source.required !== false;

      try {
        const fetched = await fetchJsonWithRetry(source.url, {
          ...retry,
          fetchImpl,
          headers: { ...(source.headers || {}), ...(retry.headers || {}) },
        });
        results[index] = {
          key: source.key,
          required,
          status: 'ok',
          data: fetched.data,
          httpStatus: fetched.status,
          attempts: fetched.attempts,
        };
      } catch (error) {
        results[index] = {
          key: source.key,
          required,
          status: 'error',
          data: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }
  }

  const workerCount = Math.min(maxConcurrent, sources.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  const failedRequired = results
    .filter(result => result.required && result.status !== 'ok')
    .map(result => result.key);
  const failedOptional = results
    .filter(result => !result.required && result.status !== 'ok')
    .map(result => result.key);

  return {
    results,
    complete: failedRequired.length === 0,
    failedRequired,
    failedOptional,
    successful: results.filter(result => result.status === 'ok').length,
    failed: results.filter(result => result.status !== 'ok').length,
    maxConcurrent,
  };
}
