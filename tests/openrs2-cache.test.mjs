import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareOpenRs2Revisions,
  inspectOpenRs2Cache,
  selectLatestCompleteOpenRs2Cache,
} from '../src/openrs2-cache.js';

const complete = (overrides = {}) => ({
  id: 2807,
  scope: 'runescape',
  game: 'oldschool',
  environment: 'live',
  language: 'en',
  timestamp: '2026-12-16T12:00:00Z',
  indexes: 25,
  valid_indexes: 25,
  groups: 121759,
  valid_groups: 121759,
  disk_store_valid: true,
  builds: [{ major: 243, minor: null }],
  ...overrides,
});

test('accepts a fully complete live English OSRS cache and canonicalises timestamp', () => {
  const result = inspectOpenRs2Cache(complete());
  assert.equal(result.complete, true);
  assert.deepEqual(result.reasons, []);
  assert.deepEqual(result.revision, { id: 2807, build: 243 });
  assert.equal(result.generatedAt, '2026-12-16T12:00:00.000Z');
  assert.equal(result.scope, 'runescape');
});

test('rejects malformed cache records and invalid identity fields', () => {
  assert.equal(inspectOpenRs2Cache(null).complete, false);
  const invalid = inspectOpenRs2Cache(complete({
    id: 0,
    scope: '../escape',
    game: 'runescape',
    environment: 'beta',
    language: 'de',
  }));
  assert.equal(invalid.complete, false);
  const codes = invalid.reasons.map(reason => reason.code);
  assert.ok(codes.includes('cache_id_invalid'));
  assert.ok(codes.includes('cache_scope_invalid'));
  assert.ok(codes.includes('cache_game_not_osrs'));
  assert.ok(codes.includes('cache_not_live'));
  assert.ok(codes.includes('cache_language_not_english'));
});

test('rejects invalid disk stores and incomplete index/group uploads', () => {
  const invalid = inspectOpenRs2Cache(complete({
    disk_store_valid: false,
    valid_indexes: 24,
    valid_groups: 121758,
  }));
  assert.equal(invalid.complete, false);
  const codes = invalid.reasons.map(reason => reason.code);
  assert.ok(codes.includes('disk_store_invalid'));
  assert.ok(codes.includes('cache_indexes_incomplete'));
  assert.ok(codes.includes('cache_groups_incomplete'));
});

test('accepts microsecond UTC timestamps and canonicalises to millisecond precision', () => {
  const result = inspectOpenRs2Cache(complete({
    timestamp: '2026-12-16T12:00:00.381222Z',
  }));
  assert.equal(result.complete, true);
  assert.equal(result.generatedAt, '2026-12-16T12:00:00.381Z');
});

test('accepts an explicit zero UTC offset and canonicalises it to Z', () => {
  const result = inspectOpenRs2Cache(complete({
    timestamp: '2026-12-16T12:00:00+00:00',
  }));
  assert.equal(result.complete, true);
  assert.equal(result.generatedAt, '2026-12-16T12:00:00.000Z');
});

test('rejects impossible calendar dates and non-UTC timestamp formats', () => {
  for (const timestamp of [
    '2027-02-30T12:00:00Z',
    '2027-01-01T12:00:00+01:00',
    '2027-01-01',
  ]) {
    const result = inspectOpenRs2Cache(complete({ timestamp }));
    assert.equal(result.complete, false);
    assert.ok(result.reasons.some(reason => reason.code === 'cache_timestamp_invalid'));
  }
});

test('rejects empty/invalid metadata counts and invalid build/timestamp fields', () => {
  const invalid = inspectOpenRs2Cache(complete({
    indexes: 0,
    groups: 0,
    valid_indexes: -1,
    builds: [],
    timestamp: null,
  }));
  assert.equal(invalid.complete, false);
  const codes = invalid.reasons.map(reason => reason.code);
  assert.ok(codes.includes('cache_indexes_empty'));
  assert.ok(codes.includes('cache_groups_empty'));
  assert.ok(codes.includes('cache_count_invalid'));
  assert.ok(codes.includes('cache_build_invalid'));
  assert.ok(codes.includes('cache_timestamp_invalid'));
});

test('compares game build first and archive ID second', () => {
  assert.equal(
    compareOpenRs2Revisions({ id: 2807, build: 243 }, { id: 2900, build: 200 }),
    1
  );
  assert.equal(
    compareOpenRs2Revisions({ id: 2807, build: 243 }, { id: 2806, build: 243 }),
    1
  );
  assert.equal(
    compareOpenRs2Revisions({ id: 2807, build: 243 }, { id: 2807, build: 243 }),
    0
  );
});

test('selects the newest complete OSRS game build, not the highest archive ID', () => {
  const latestBuild = complete({ id: 2807, builds: [{ major: 243, minor: null }] });
  const laterImportOlderGame = complete({ id: 2900, builds: [{ major: 200, minor: null }] });
  const selected = selectLatestCompleteOpenRs2Cache([
    laterImportOlderGame,
    latestBuild,
  ]);
  assert.equal(selected.selected.id, 2807);
  assert.deepEqual(selected.revision, { id: 2807, build: 243 });
  assert.equal(selected.generatedAt, '2026-12-16T12:00:00.000Z');
});

test('skips partial newer uploads and reports the rejected cache', () => {
  const valid = complete();
  const partial = complete({ id: 2810, valid_groups: 4 });
  const selected = selectLatestCompleteOpenRs2Cache([valid, partial]);
  assert.equal(selected.selected.id, valid.id);
  assert.equal(selected.rejected.length, 1);
  assert.equal(selected.rejected[0].cacheId, 2810);
  assert.ok(selected.rejected[0].reasons.some(reason => reason.code === 'cache_groups_incomplete'));
});

test('does not select other games, environments or languages', () => {
  const selected = selectLatestCompleteOpenRs2Cache([
    complete({ id: 3000, game: 'runescape' }),
    complete({ id: 3001, environment: 'beta' }),
    complete({ id: 3002, language: 'de' }),
  ]);
  assert.equal(selected.selected, null);
  assert.ok(selected.reasons.some(reason => reason.code === 'no_complete_live_osrs_cache'));
  assert.equal(selected.rejected.length, 3);
});

test('rejects invalid cache collections and malformed revision comparisons', () => {
  const selected = selectLatestCompleteOpenRs2Cache(null);
  assert.equal(selected.selected, null);
  assert.ok(selected.reasons.some(reason => reason.code === 'cache_list_invalid'));

  assert.throws(
    () => compareOpenRs2Revisions({ id: 1, build: 0 }, { id: 2, build: 1 }),
    /positive safe-integer/
  );
});
