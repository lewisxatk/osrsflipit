import test from "node:test";
import assert from "node:assert/strict";
import { normalizeMarketHistory, observedPriceAt, marketHistoryCsv } from "../src/chart-engine.js";

test("history is sorted chronologically and duplicate timestamps resolve deterministically", () => {
  const rows = normalizeMarketHistory([
    { timestamp: 3000, buy: 110, sell: 120, volume: 3 },
    { timestamp: 1000, buy: 90, sell: 100, volume: 1 },
    { timestamp: 3000, buy: 111, sell: 121, volume: 4 },
    { timestamp: 2000, buy: 100, sell: 105, volume: 2 }
  ]);
  assert.deepEqual(rows.map(x => x.timestamp), [1000, 2000, 3000]);
  assert.equal(rows[2].buy, 111);
  assert.equal(rows[2].volume, 4);
});

test("invalid timestamps and invalid prices are rejected without fabricated replacements", () => {
  const rows = normalizeMarketHistory([
    { timestamp: 0, buy: 99, sell: 100 },
    { timestamp: NaN, buy: 99, sell: 100 },
    { timestamp: 1000, buy: -1, sell: Infinity },
    { timestamp: 2000, buy: null, sell: 125, volume: 0 }
  ]);
  assert.deepEqual(rows, [{ timestamp: 2000, buy: null, sell: 125, volume: 0 }]);
});

test("missing buy or sell observations remain null so chart lines can show gaps", () => {
  const rows = normalizeMarketHistory([
    { timestamp: 1000, buy: 100, sell: null },
    { timestamp: 2000, buy: null, sell: 125 }
  ]);
  assert.equal(rows[0].sell, null);
  assert.equal(rows[1].buy, null);
  assert.equal(observedPriceAt(rows[0], "sell"), null);
  assert.equal(observedPriceAt(rows[1], "buy"), null);
  assert.equal(observedPriceAt(rows[1], "sell"), 125);
});

test("empty and malformed inputs safely return an empty series", () => {
  assert.deepEqual(normalizeMarketHistory(null), []);
  assert.deepEqual(normalizeMarketHistory([{ timestamp: "bad" }]), []);
  assert.equal(observedPriceAt(null, "buy"), null);
});

test("CSV export includes only normalized observed samples and leaves missing prices blank", () => {
  const csv = marketHistoryCsv([
    { timestamp: 2000, buy: null, sell: 125, volume: 4 },
    { timestamp: 1000, buy: 100, sell: 110, volume: 2 },
    { timestamp: 3000, buy: -1, sell: null, volume: 0 }
  ], "Abyssal whip");
  const lines = csv.split("\\n");
  assert.equal(lines.length, 3);
  assert.match(lines[1], /Abyssal whip/);
  assert.match(lines[2], /,125,4$/);
  assert.ok(!csv.includes("-1"));
});
