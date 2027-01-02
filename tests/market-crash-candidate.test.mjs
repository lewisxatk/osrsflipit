import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMarketCrashCandidate } from '../src/market-crash-candidate.js';

const hour = 60 * 60 * 1000;
const now = 1_800_000_000_000;

function sampleRows({
  prices = [100, 100, 99, 98, 97, 80],
  volumes = [10, 12, 11, 10, 12, 30],
  startAt = now - 5 * hour,
} = {}) {
  return prices.map((price, index) => ({
    capturedAt: startAt + index * hour,
    price,
    volume: volumes[index],
  }));
}

test('marks a steep recent price fall as a candidate only with a confirming volume surge', () => {
  const result = evaluateMarketCrashCandidate(sampleRows(), { now });
  assert.equal(result.status, 'candidate');
  assert.equal(result.candidate, true);
  assert.equal(result.reason, 'price_drop_with_confirming_volume');
  assert.equal(result.peakPrice, 100);
  assert.equal(result.latestPrice, 80);
  assert.equal(result.dropPct, 0.2);
  assert.equal(result.volumeMultiple, 30 / 11.5);
  assert.equal(result.volumeCoverage, 1);
});

test('keeps price-drop, median-volume and surge calculations finite at large magnitudes', () => {
  const largeBaseline = Number.MAX_VALUE * 0.6;
  const rows = sampleRows({
    prices: [
      Number.MAX_VALUE,
      Number.MAX_VALUE,
      Number.MAX_VALUE,
      Number.MAX_VALUE,
      Number.MAX_VALUE,
      Number.MIN_VALUE,
    ],
    volumes: [
      largeBaseline,
      largeBaseline,
      largeBaseline,
      largeBaseline,
      largeBaseline,
      Number.MAX_VALUE,
    ],
  });
  const result = evaluateMarketCrashCandidate(rows, { now });
  assert.equal(result.status, 'candidate');
  assert.equal(result.dropPct, 1);
  assert.ok(Number.isFinite(result.baselineMedianVolume));
  assert.ok(Number.isFinite(result.volumeMultiple));
});

test('rejects a volume multiplier that cannot be represented safely', () => {
  const rows = sampleRows({
    volumes: [
      Number.MIN_VALUE,
      Number.MIN_VALUE,
      Number.MIN_VALUE,
      Number.MIN_VALUE,
      Number.MIN_VALUE,
      Number.MAX_VALUE,
    ],
  });
  const result = evaluateMarketCrashCandidate(rows, { now });
  assert.equal(result.reason, 'volume_multiple_not_finite');
});

test('rejects a steep fall without a recent downward move', () => {
  const rows = sampleRows({ prices: [100, 100, 99, 98, 80, 80] });
  assert.equal(evaluateMarketCrashCandidate(rows, { now }).reason, 'latest_price_not_falling');
});

test('rejects a price fall without a meaningful volume surge', () => {
  const rows = sampleRows({ volumes: [10, 12, 11, 10, 12, 13] });
  assert.equal(evaluateMarketCrashCandidate(rows, { now }).reason, 'volume_surge_below_threshold');
});

test('rejects incomplete volume coverage rather than treating missing volume as zero', () => {
  const rows = sampleRows({ volumes: [10, null, null, 10, 12, 30] });
  const result = evaluateMarketCrashCandidate(rows, { now, minimumVolumeCoverage: 0.8 });
  assert.equal(result.reason, 'insufficient_volume_coverage');
});

test('rejects stale observations and excessive gaps', () => {
  const stale = sampleRows({ startAt: now - 10 * hour });
  assert.equal(evaluateMarketCrashCandidate(stale, { now }).reason, 'stale_observations');

  const gap = sampleRows({ startAt: now - 10 * hour });
  gap[3].capturedAt += 3 * hour;
  gap[4].capturedAt += 3 * hour;
  gap[5].capturedAt += 3 * hour;
  assert.equal(evaluateMarketCrashCandidate(gap, { now, maximumAgeMs: 8 * hour }).reason, 'history_gap_too_large');
});

test('rejects too few observations and too little total history span', () => {
  assert.equal(evaluateMarketCrashCandidate(sampleRows().slice(-4), { now }).reason, 'insufficient_observations');
  const short = sampleRows({ startAt: now - 30 * 60 * 1000 }).map((row, index) => ({ ...row, capturedAt: now - 30 * 60 * 1000 + index * 5 * 60 * 1000 }));
  assert.equal(evaluateMarketCrashCandidate(short, { now, minimumSpanMs: 2 * hour }).reason, 'insufficient_history_span');
});

test('rejects zero latest volume and zero baseline volume', () => {
  const latestZero = sampleRows({ volumes: [10, 12, 11, 10, 12, 0] });
  assert.equal(evaluateMarketCrashCandidate(latestZero, { now }).reason, 'latest_volume_missing_or_zero');

  const baselineZero = sampleRows({ volumes: [0, 0, 0, 0, 0, 30] });
  assert.equal(evaluateMarketCrashCandidate(baselineZero, { now }).reason, 'baseline_volume_not_meaningful');
});

test('rejects duplicate or unsorted timestamps', () => {
  const rows = sampleRows();
  rows[2].capturedAt = rows[1].capturedAt;
  assert.equal(evaluateMarketCrashCandidate(rows, { now }).reason, 'observations_not_strictly_chronological');
});

test('rejects invalid options and malformed price data', () => {
  assert.throws(() => evaluateMarketCrashCandidate([], { minimumDropPct: 1 }), /between 0 and 1/);
  assert.throws(() => evaluateMarketCrashCandidate([{ capturedAt: 1, price: 0, volume: 0 }]), /positive finite price/);
});
