import test from 'node:test';
import assert from 'node:assert/strict';
import {
  joinLatestWithHourlyVolume,
  assessVolumeCoverage,
  buildHourlyHistoryRows,
  volumeWeightedHourlyPrice,
} from '../src/market-volume.js';

const latest = {
  data: {
    '4151': { high: 1250000, highTime: 1700000100, low: 1245000, lowTime: 1700000000 },
    '995': { high: 2500, highTime: 1700000100, low: 2400, lowTime: 1700000000 },
    '1127': { high: 9000, highTime: 1700000100, low: 8500, lowTime: 1700000000 },
  },
};

const hourly = {
  timestamp: 1700000000,
  data: {
    '4151': { avgHighPrice: 1251000.5, highPriceVolume: 12, avgLowPrice: 1244000.25, lowPriceVolume: 18 },
    '995': { avgHighPrice: 2490, highPriceVolume: 0, avgLowPrice: 2410, lowPriceVolume: 5 },
    '1127': { avgHighPrice: 9000, highPriceVolume: 7 },
  },
};

test('joins latest instant prices to hourly averages and complete trade volumes by item ID', () => {
  const joined = joinLatestWithHourlyVolume(latest, hourly);
  assert.equal(joined['4151'].high, 1250000);
  assert.equal(joined['4151'].avgHighPrice, 1251000.5);
  assert.equal(joined['4151'].totalVolume, 30);
  assert.equal(joined['4151'].volumeKnown, true);
});

test('does not turn a missing volume record into a false zero-volume observation', () => {
  const joined = joinLatestWithHourlyVolume(latest, { timestamp: hourly.timestamp, data: {} });
  assert.equal(joined['1127'].totalVolume, null);
  assert.equal(joined['1127'].volumeKnown, false);
});

test('does not treat a partial high/low volume pair as a complete total', () => {
  const joined = joinLatestWithHourlyVolume(latest, hourly);
  assert.equal(joined['1127'].highPriceVolume, 7);
  assert.equal(joined['1127'].lowPriceVolume, null);
  assert.equal(joined['1127'].totalVolume, null);
  assert.equal(joined['1127'].volumeKnown, false);
});

test('does not coerce null, blank or boolean volume values into zero', () => {
  const payload = { timestamp: hourly.timestamp, data: {
    '4151': { highPriceVolume: null, lowPriceVolume: 0 },
    '995': { highPriceVolume: '', lowPriceVolume: 0 },
    '1127': { highPriceVolume: false, lowPriceVolume: 0 },
  } };
  const joined = joinLatestWithHourlyVolume(latest, payload);
  for (const id of ['4151', '995', '1127']) {
    assert.equal(joined[id].totalVolume, null);
    assert.equal(joined[id].volumeKnown, false);
  }
});

test('preserves genuine zero volume when both sides are present', () => {
  const zero = { timestamp: hourly.timestamp, data: {
    '995': { highPriceVolume: 0, lowPriceVolume: 5 },
  } };
  const joined = joinLatestWithHourlyVolume(latest, zero);
  assert.equal(joined['995'].highPriceVolume, 0);
  assert.equal(joined['995'].lowPriceVolume, 5);
  assert.equal(joined['995'].totalVolume, 5);
});

test('coverage gate requires complete pairs, minimum item count and minimum coverage', () => {
  const broadLatest = { data: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [String(i + 1), { high: 1 }])) };
  const broadHourly = { data: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [String(i + 1), { highPriceVolume: 1, lowPriceVolume: 1 }])) };
  broadHourly.data['21'] = { highPriceVolume: 1 };
  const pass = assessVolumeCoverage(broadLatest, broadHourly, { minimumItems: 10, minimumCoverage: 0.05 });
  const fail = assessVolumeCoverage(broadLatest, broadHourly, { minimumItems: 25, minimumCoverage: 0.05 });
  assert.equal(pass.reliable, true);
  assert.equal(pass.coverage, 0.1);
  assert.equal(fail.reliable, false);
});

test('computes a volume-weighted average instead of biasing history to the low side', () => {
  const price = volumeWeightedHourlyPrice({
    avgHighPrice: 1251000.5,
    highPriceVolume: 12,
    avgLowPrice: 1244000.25,
    lowPriceVolume: 18,
  });
  assert.equal(price, 1246800.35);
});

test('a zero-volume side contributes zero weight and need not have an average price', () => {
  assert.equal(volumeWeightedHourlyPrice({
    avgHighPrice: null,
    highPriceVolume: 0,
    avgLowPrice: 2410,
    lowPriceVolume: 5,
  }), 2410);
});

test('rejects zero total volume and positive-volume sides without average prices', () => {
  assert.equal(volumeWeightedHourlyPrice({
    avgHighPrice: 100,
    highPriceVolume: 0,
    avgLowPrice: 90,
    lowPriceVolume: 0,
  }), null);
  assert.equal(volumeWeightedHourlyPrice({
    avgHighPrice: null,
    highPriceVolume: 2,
    avgLowPrice: 90,
    lowPriceVolume: 3,
  }), null);
});

test('builds compact hourly history with weighted price and seconds converted to milliseconds', () => {
  const complete = { ...hourly, data: {
    '4151': hourly.data['4151'],
    '995': hourly.data['995'],
  } };
  const rows = buildHourlyHistoryRows(complete, { 4151: { name: 'Abyssal whip' } });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].capturedAt, 1700000000000);
  const whip = rows.find(row => row.itemId === 4151);
  assert.ok(whip);
  assert.equal(whip.price, 1246800);
  assert.equal(whip.volume, 30);
  assert.equal(whip.source, 'osrs-wiki-1h');
});

test('omits history rows when only one positive-volume side has a valid average price', () => {
  const rows = buildHourlyHistoryRows({
    timestamp: hourly.timestamp,
    data: {
      '4151': { avgHighPrice: null, highPriceVolume: 4, avgLowPrice: 100, lowPriceVolume: 3 },
    },
  });
  assert.deepEqual(rows, []);
});

test('rejects malformed, missing and zero timestamps plus invalid IDs/prices', () => {
  assert.deepEqual(buildHourlyHistoryRows({ data: { '1': { avgLowPrice: 10, highPriceVolume: 1, lowPriceVolume: 2 } } }), []);
  assert.deepEqual(buildHourlyHistoryRows({ timestamp: null, data: { '1': { avgLowPrice: 10, highPriceVolume: 1, lowPriceVolume: 2 } } }), []);
  assert.deepEqual(buildHourlyHistoryRows({ timestamp: 0, data: { '1': { avgLowPrice: 10, highPriceVolume: 1, lowPriceVolume: 2 } } }), []);
  assert.deepEqual(buildHourlyHistoryRows({ timestamp: 10, data: { nope: { avgLowPrice: 10, highPriceVolume: 1, lowPriceVolume: 2 }, '2': { avgLowPrice: 0, highPriceVolume: 1, lowPriceVolume: 2 } } }), []);
});

test('uses Europe/London hour buckets rather than UTC during British Summer Time', () => {
  const summerTimestamp = Date.UTC(2023, 6, 1, 12, 0, 0) / 1000;
  const rows = buildHourlyHistoryRows({
    timestamp: summerTimestamp,
    data: { '4151': { avgHighPrice: 110, avgLowPrice: 100, highPriceVolume: 1, lowPriceVolume: 2 } },
  });
  assert.equal(rows[0].localHour, 13);
});

test('formats midnight as hour zero in the Europe/London time zone', () => {
  const midnightTimestamp = Date.UTC(2023, 0, 2, 0, 0, 0) / 1000;
  const rows = buildHourlyHistoryRows({
    timestamp: midnightTimestamp,
    data: { '4151': { avgHighPrice: 110, avgLowPrice: 100, highPriceVolume: 1, lowPriceVolume: 2 } },
  });
  assert.equal(rows[0].localHour, 0);
});


test('rejects a complete-looking volume pair whose combined value overflows', () => {
  const joined = joinLatestWithHourlyVolume(
    { data: { '4151': { high: 100, low: 90 } } },
    { timestamp: 1700000000, data: {
      '4151': { highPriceVolume: Number.MAX_VALUE, lowPriceVolume: Number.MAX_VALUE },
    } },
  );
  assert.equal(joined['4151'].volumeKnown, false);
  assert.equal(joined['4151'].totalVolume, null);

  const coverage = assessVolumeCoverage(
    { data: { '4151': { high: 100 } } },
    { data: { '4151': {
      highPriceVolume: Number.MAX_VALUE,
      lowPriceVolume: Number.MAX_VALUE,
    } } },
    { minimumItems: 1, minimumCoverage: 0 },
  );
  assert.equal(coverage.volumeItems, 0);
  assert.equal(coverage.reliable, false);
});

test('omits history rows when combined traded volume overflows', () => {
  const rows = buildHourlyHistoryRows({
    timestamp: 1700000000,
    data: { '4151': {
      avgHighPrice: 100,
      highPriceVolume: Number.MAX_VALUE,
      avgLowPrice: 90,
      lowPriceVolume: Number.MAX_VALUE,
    } },
  });
  assert.deepEqual(rows, []);
});
