const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

function abortError(signal) {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason;
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError(signal);
}

const sleep = (milliseconds, signal) => new Promise((resolve, reject) => {
  throwIfAborted(signal);
  const timer = setTimeout(() => {
    signal?.removeEventListener('abort', onAbort);
    resolve();
  }, milliseconds);
  const onAbort = () => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    reject(abortError(signal));
  };
  signal?.addEventListener('abort', onAbort, { once: true });
});

async function waitForRetry(wait, milliseconds, signal) {
  throwIfAborted(signal);
  if (wait === sleep) {
    await sleep(milliseconds, signal);
    return;
  }
  if (!signal) {
    await wait(milliseconds);
    return;
  }

  let onAbort;
  const aborted = new Promise((resolve, reject) => {
    onAbort = () => reject(abortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
  });

  try {
    await Promise.race([
      Promise.resolve().then(() => wait(milliseconds)),
      aborted,
    ]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
  throwIfAborted(signal);
}

function retryAfterMilliseconds(headers, nowMs) {
  const raw = headers?.get?.('retry-after') ?? headers?.get?.('Retry-After');
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;

  const value = String(raw).trim();
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);

  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - nowMs) : null;
}

function backoffMilliseconds(attempt, baseDelayMs, maxDelayMs) {
  return Math.min(maxDelayMs, baseDelayMs * (2 ** (attempt - 1)));
}

/**
 * Fetch JSON using GET with bounded retries for transient upstream failures.
 *
 * This helper is intentionally GET-only: retries must not replay a mutating
 * request. Network errors, malformed JSON and selected transient HTTP statuses
 * can be retried. Retry-After is honoured; a value above the configured ceiling
 * fails closed instead of retrying earlier than the upstream requested.
 *
 * Abort signals cancel both active fetches and retry backoff, so a cancelled
 * batch does not wake later and issue another upstream request.
 *
 * Returns { data, status, attempts }. Inject fetchImpl and wait for tests.
 */
export async function fetchJsonWithRetry(url, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    headers = {},
    signal,
    maxAttempts = 3,
    baseDelayMs = 250,
    maxDelayMs = 4000,
    maxRetryAfterMs = 30000,
    wait = sleep,
    now = Date.now,
  } = options;

  if (typeof url !== 'string' || url.trim() === '') {
    throw new TypeError('A non-empty URL is required.');
  }
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('A fetch implementation is required.');
  }
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 8) {
    throw new RangeError('maxAttempts must be an integer between 1 and 8.');
  }
  if (!Number.isFinite(baseDelayMs) || baseDelayMs < 0 ||
      !Number.isFinite(maxDelayMs) || maxDelayMs < baseDelayMs) {
    throw new RangeError('Retry delays must be finite and maxDelayMs must be at least baseDelayMs.');
  }
  if (!Number.isFinite(maxRetryAfterMs) || maxRetryAfterMs < 0) {
    throw new RangeError('maxRetryAfterMs must be a finite non-negative number.');
  }
  if (typeof wait !== 'function' || typeof now !== 'function') {
    throw new TypeError('wait and now must be functions.');
  }

  const requestInit = {
    method: 'GET',
    headers: { Accept: 'application/json', ...headers },
  };
  if (signal) requestInit.signal = signal;

  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    throwIfAborted(signal);
    let response;

    try {
      response = await fetchImpl(url, requestInit);
      throwIfAborted(signal);
    } catch (error) {
      if (signal?.aborted) throw abortError(signal);
      if (error?.name === 'AbortError') throw error;
      lastError = new Error(`GET request failed on attempt ${attempt}.`, { cause: error });
      if (attempt === maxAttempts) throw lastError;
      await waitForRetry(wait, backoffMilliseconds(attempt, baseDelayMs, maxDelayMs), signal);
      continue;
    }

    if (!response?.ok) {
      const status = Number(response?.status);
      const failure = new Error(`Upstream returned HTTP ${Number.isFinite(status) ? status : 'unknown'}.`);
      if (!RETRYABLE_STATUSES.has(status) || attempt === maxAttempts) throw failure;

      const serverDelay = retryAfterMilliseconds(response.headers, now());
      if (serverDelay !== null && serverDelay > maxRetryAfterMs) {
        throw new Error(`Upstream Retry-After (${serverDelay}ms) exceeds the configured retry ceiling (${maxRetryAfterMs}ms).`);
      }

      const delay = Math.max(
        backoffMilliseconds(attempt, baseDelayMs, maxDelayMs),
        serverDelay ?? 0,
      );
      await waitForRetry(wait, delay, signal);
      continue;
    }

    try {
      const data = await response.json();
      throwIfAborted(signal);
      return {
        data,
        status: Number(response.status) || 200,
        attempts: attempt,
      };
    } catch (error) {
      if (signal?.aborted) throw abortError(signal);
      if (error?.name === 'AbortError') throw error;
      lastError = new Error(`Upstream returned invalid JSON on attempt ${attempt}.`, { cause: error });
      if (attempt === maxAttempts) throw lastError;
      await waitForRetry(wait, backoffMilliseconds(attempt, baseDelayMs, maxDelayMs), signal);
    }
  }

  throw lastError ?? new Error('Upstream request failed without a response.');
}
