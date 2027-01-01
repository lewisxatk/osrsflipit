const SAFE_SCOPE = /^[a-z0-9_-]+$/i;

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isPositiveInteger = value => Number.isSafeInteger(value) && value > 0;
const isNonNegativeInteger = value => Number.isSafeInteger(value) && value >= 0;

function reject(code, field) {
  return field ? { code, field } : { code };
}

/**
 * Inspect OpenRS2's caches.json record using the published metadata contract.
 *
 * A complete archive must be the English live OSRS cache, have a valid disk
 * store, and report every index and group valid. A timestamp and a positive
 * game build are also required so the selected revision can be freshness
 * checked and ordered deterministically.
 */
export function inspectOpenRs2Cache(cache) {
  const reasons = [];
  if (!isRecord(cache)) {
    return {
      complete: false,
      reasons: [reject('cache_record_invalid')],
      revision: null,
      generatedAt: null,
      cacheId: null,
    };
  }

  const cacheId = isPositiveInteger(cache.id) ? cache.id : null;
  if (cacheId === null) reasons.push(reject('cache_id_invalid', 'id'));

  if (typeof cache.scope !== 'string' || !SAFE_SCOPE.test(cache.scope)) {
    reasons.push(reject('cache_scope_invalid', 'scope'));
  }
  if (cache.game !== 'oldschool') reasons.push(reject('cache_game_not_osrs', 'game'));
  if (cache.environment !== 'live') reasons.push(reject('cache_not_live', 'environment'));
  if (cache.language !== 'en') reasons.push(reject('cache_language_not_english', 'language'));
  if (cache.disk_store_valid !== true) reasons.push(reject('disk_store_invalid', 'disk_store_valid'));

  const counts = [
    ['indexes', cache.indexes],
    ['valid_indexes', cache.valid_indexes],
    ['groups', cache.groups],
    ['valid_groups', cache.valid_groups],
  ];
  for (const [field, value] of counts) {
    if (!isNonNegativeInteger(value)) reasons.push(reject('cache_count_invalid', field));
  }
  if (isNonNegativeInteger(cache.indexes) && cache.indexes <= 0) {
    reasons.push(reject('cache_indexes_empty', 'indexes'));
  }
  if (isNonNegativeInteger(cache.groups) && cache.groups <= 0) {
    reasons.push(reject('cache_groups_empty', 'groups'));
  }
  if (
    isNonNegativeInteger(cache.indexes) &&
    isNonNegativeInteger(cache.valid_indexes) &&
    cache.valid_indexes !== cache.indexes
  ) {
    reasons.push(reject('cache_indexes_incomplete', 'valid_indexes'));
  }
  if (
    isNonNegativeInteger(cache.groups) &&
    isNonNegativeInteger(cache.valid_groups) &&
    cache.valid_groups !== cache.groups
  ) {
    reasons.push(reject('cache_groups_incomplete', 'valid_groups'));
  }

  const build = Array.isArray(cache.builds) ? cache.builds[0] : null;
  const buildMajor = isRecord(build) && isPositiveInteger(build.major) ? build.major : null;
  if (buildMajor === null) reasons.push(reject('cache_build_invalid', 'builds[0].major'));

  let generatedAt = null;
  if (typeof cache.timestamp !== 'string') {
    reasons.push({ ...reject('cache_timestamp_invalid', 'timestamp'), value: cache.timestamp });
  } else {
    const timestampMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:Z|\+00:00)$/.exec(cache.timestamp);
    const timestampMs = Date.parse(cache.timestamp);
    if (!timestampMatch || !Number.isFinite(timestampMs)) {
      reasons.push({ ...reject('cache_timestamp_invalid', 'timestamp'), value: cache.timestamp });
    } else {
      const date = new Date(timestampMs);
      const expected = [
        Number(timestampMatch[1]),
        Number(timestampMatch[2]) - 1,
        Number(timestampMatch[3]),
        Number(timestampMatch[4]),
        Number(timestampMatch[5]),
        Number(timestampMatch[6]),
      ];
      const actual = [
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate(),
        date.getUTCHours(),
        date.getUTCMinutes(),
        date.getUTCSeconds(),
      ];
      const milliseconds = timestampMatch[7] === undefined
        ? 0
        : Number(timestampMatch[7].slice(0, 3).padEnd(3, '0'));
      if (expected.some((part, index) => part !== actual[index]) ||
          date.getUTCMilliseconds() !== milliseconds) {
        reasons.push({ ...reject('cache_timestamp_invalid', 'timestamp'), value: cache.timestamp });
      } else {
        generatedAt = date.toISOString();
      }
    }
  }

  const complete = reasons.length === 0;
  return {
    complete,
    reasons,
    cacheId,
    revision: complete ? { id: cache.id, build: buildMajor } : null,
    generatedAt: complete ? generatedAt : null,
    scope: complete ? cache.scope : null,
  };
}

/**
 * Compare OpenRS2 revisions in game order: game build first, then archive ID.
 * Archive IDs alone follow import order and can rank an older build higher.
 * Returns -1, 0 or 1.
 */
export function compareOpenRs2Revisions(left, right) {
  if (!isRecord(left) || !isRecord(right) ||
      !isPositiveInteger(left.build) || !isPositiveInteger(right.build) ||
      !isPositiveInteger(left.id) || !isPositiveInteger(right.id)) {
    throw new TypeError('Both OpenRS2 revisions must contain positive safe-integer id and build values.');
  }
  if (left.build !== right.build) return left.build < right.build ? -1 : 1;
  if (left.id !== right.id) return left.id < right.id ? -1 : 1;
  return 0;
}

/**
 * Pick the highest complete live English OSRS cache, using game build then ID.
 * Invalid/incomplete cache entries are returned as rejected metadata only;
 * no disk archive is fetched by this selector.
 */
export function selectLatestCompleteOpenRs2Cache(caches) {
  if (!Array.isArray(caches)) {
    return {
      selected: null,
      revision: null,
      generatedAt: null,
      rejected: [],
      reasons: [reject('cache_list_invalid')],
    };
  }

  const eligible = [];
  const rejected = [];
  for (const cache of caches) {
    const inspection = inspectOpenRs2Cache(cache);
    if (inspection.complete) {
      eligible.push({ cache, inspection });
    } else {
      rejected.push({
        cacheId: inspection.cacheId,
        reasons: inspection.reasons,
      });
    }
  }

  eligible.sort((left, right) =>
    compareOpenRs2Revisions(right.inspection.revision, left.inspection.revision)
  );

  const latest = eligible[0];
  if (!latest) {
    return {
      selected: null,
      revision: null,
      generatedAt: null,
      rejected,
      reasons: [reject('no_complete_live_osrs_cache')],
    };
  }

  return {
    selected: latest.cache,
    revision: latest.inspection.revision,
    generatedAt: latest.inspection.generatedAt,
    rejected,
    reasons: [],
  };
}
