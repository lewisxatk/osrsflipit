import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("../src/main.jsx", import.meta.url), "utf8");
const start = source.indexOf("function TradingTerminal(");
const end = source.indexOf("\nfunction ", start + 10);
const terminal = source.slice(start, end);
const layout = readFileSync(new URL("../src/layout-refresh.css", import.meta.url), "utf8");
test("multi-graph comparisons do not turn missing metric observations into zero", () => {
  const start = source.indexOf("function MultiGraphComparison(");
  const end = source.indexOf("\nfunction ", start + 10);
  const comparison = source.slice(start, end);
  assert.ok(comparison.includes("p[g.key]!=null&&Number.isFinite(Number(p[g.key]))"));
  assert.ok(comparison.includes("latest?g.format(latest[g.key]):\"—\""));
  assert.ok(comparison.includes("connectNulls={false}"));
});

test("Trading Terminal declares all chart control state before effects and render", () => {
  for (const declaration of [
    "const [showVolume,setShowVolume]=useState",
    "const [showGrid,setShowGrid]=useState",
    "const [chartStyle,setChartStyle]=useState",
    "const [crosshair,setCrosshair]=useState",
  ]) assert.ok(terminal.includes(declaration), `Missing ${declaration}`);
  for (const identifier of ["showVolume", "showGrid", "chartStyle", "crosshair"]) assert.ok(terminal.includes(identifier));
});

test("Trading Terminal history uses normalized observations and preserves missing-price gaps", () => {
  assert.ok(source.includes('normalizeMarketHistory(r.data.slice(-(counts[range]||168))'));
  assert.ok(source.includes('normalizeMarketHistory((r?.data||[]).slice(-168)'));
  assert.ok(source.includes('normalizeMarketHistory(history).map'));
  assert.ok(source.includes('connectNulls={false}'));
  assert.doesNotMatch(terminal, /const chartValue=/, "tooltips must not interpolate missing observations");
});

test("chart tooltip reports missing buy/sell observations honestly and lines do not bridge gaps", () => {
  assert.ok(terminal.includes('const observed=(key)=>'));
  assert.ok(terminal.includes('buyAt!=null?money(buyAt):"—"'));
  assert.ok(terminal.includes('sellAt!=null?money(sellAt):"—"'));
  assert.ok(terminal.includes('connectNulls={false}'));
  assert.doesNotMatch(terminal, /estimated|left\.v\+\(right\.v-left\.v\)/);
});

test("Trading Terminal exposes range reset, brush zoom, fullscreen and observed CSV export", () => {
  assert.ok(terminal.includes("Brush dataKey=\"timestamp\""));
  assert.ok(terminal.includes("setBrushWindow(null)"));
  assert.ok(terminal.includes("requestFullscreen"));
  assert.ok(terminal.includes("marketHistoryCsv"));
  assert.ok(terminal.includes("Export observed chart data as CSV"));
});

test("brush reset effect is declared after selected item to avoid temporal-dead-zone crashes", () => {
  const selectedAt = terminal.indexOf("const selected=items.find");
  const effectAt = terminal.indexOf("useEffect(()=>{setBrushWindow(null)},[selected?.id,range])");
  assert.ok(selectedAt >= 0 && effectAt > selectedAt);
});

test("chart brush resets when selected item or timeframe changes and controls are labelled", () => {
  assert.ok(terminal.includes("useEffect(()=>{setBrushWindow(null)},[selected?.id,range])"));
  assert.ok(terminal.includes('aria-label="Reset chart zoom"'));
  assert.ok(terminal.includes('aria-label="Export observed chart data as CSV"'));
  assert.ok(terminal.includes('aria-label="Expand chart fullscreen"'));
});

test("mobile chart toolbar wraps annotation controls without clipping the last action", () => {
  assert.match(layout, /\.td-chart-tools\{[^}]*flex-wrap:wrap!important/);
  assert.match(layout, /\.td-chart-tools\{[^}]*padding-right:64px!important[^}]*flex-wrap:wrap!important/);
  assert.match(layout, /\.td-chart-tools \.td-chart-note-input\{flex:1 1 125px!important/);
});

test("Trading Terminal supports persistent per-item chart annotations and removal", () => {
  assert.ok(terminal.includes('osrshub-terminal-chart-notes'));
  assert.ok(terminal.includes('const addChartNote='));
  assert.ok(terminal.includes('activeChartNotes.map(note=><ReferenceLine'));
  assert.ok(terminal.includes('aria-label="Chart annotation text"'));
  assert.ok(terminal.includes('aria-label="Add chart annotation"'));
  assert.ok(terminal.includes('Remove annotation'));
});

test("mobile chart toolbar reserves space for the floating quick calculator", () => {
  const styles = readFileSync(new URL("../src/layout-refresh.css", import.meta.url), "utf8");
  assert.match(styles, /@media\(max-width:520px\)[\s\S]*?\.terminalDesk \.td-chart-tools\{padding-right:64px!important/,"mobile chart controls reserve clear space beside the floating calculator");
});
