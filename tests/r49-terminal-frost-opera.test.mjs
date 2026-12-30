import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../src/main.jsx", import.meta.url), "utf8");
const styles = readFileSync(new URL("../src/upgrade.css", import.meta.url), "utf8");

test("Trading Terminal calculator starts closed and remains user-toggleable", () => {
  assert.ok(app.includes('const [showFlipCalc,setShowFlipCalc]=useState(false);'));
  assert.ok(app.includes('onClick={()=>setShowFlipCalc(v=>!v)}'));
});

test("Trading Terminal has independent persistent Custom Scanner profiles", () => {
  assert.ok(app.includes('safeRead("osrshub-terminal-profiles",[])'));
  assert.ok(app.includes('localStorage.setItem("osrshub-terminal-profiles"'));
  assert.ok(app.includes('["custom","Custom Scanner"]'));
  assert.ok(app.includes("td-custom-scanner"));
  assert.ok(app.includes('"osrshub-terminal-profiles"'));
});

test("Ivory & Ink is the default while legacy themes remain selectable and persistent", () => {
  const watched = readFileSync(new URL("../src/watched-redesign.css", import.meta.url), "utf8");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const designSystem = readFileSync(new URL("../src/design-system.css", import.meta.url), "utf8");
  assert.ok(app.includes('safeRead("osrsflipit-theme",safeRead("osrshub-theme","ivory"))'));
  assert.ok(app.includes('["ivory","ink","watched","dark","aurora","void","frost","opera","light"]'));
  assert.ok(app.includes('document.documentElement.dataset.theme=theme'));
  assert.ok(app.includes('saved==="graphite"?"dark":saved'));
  assert.ok(app.includes('theme==="light"||theme==="frost"||theme==="ivory"?"light":"dark"'));
  assert.ok(styles.includes('html[data-theme="dark"]{'));
  assert.ok(app.includes('import "./design-system.css"'));
  assert.ok(designSystem.includes('@import "./watched-redesign.css";'));
  assert.ok(app.includes('aria-label="Choose appearance"'));
  assert.ok(app.includes('aria-pressed={theme==="ivory"}'));
  assert.ok(app.includes('aria-pressed={theme==="ink"}'));
  assert.ok(app.includes('aria-pressed={theme==="watched"}'));
  assert.ok(app.includes('aria-pressed={theme==="dark"}'));
  assert.ok(app.includes('aria-pressed={theme==="aurora"}'));
  assert.ok(app.includes('aria-pressed={theme==="void"}'));
  assert.ok(app.includes('aria-pressed={theme==="frost"}'));
  assert.ok(app.includes('aria-pressed={theme==="opera"}'));
  assert.ok(app.includes('aria-pressed={theme==="light"}'));
  assert.ok(!app.includes('document.documentElement.dataset.theme="watched"'));
  assert.ok(watched.includes("--wh-orange:#ff6a24"));
  assert.ok(watched.includes("--wh-bg:#090a0b"));
  assert.ok(watched.includes('html[data-theme="watched"]{'));
  assert.ok(watched.includes("--oh-surface:#141819!important"));
  assert.ok(watched.includes(".pulseMain strong"));
  assert.ok(watched.includes(".marketEvents:after"));
  assert.ok(watched.includes("body:before"));
  assert.ok(watched.includes(".tickerTrack button"));
  assert.ok(watched.includes(".cs-paperdoll"));
  assert.ok(watched.includes(".recharts-cartesian-grid line"));
  assert.ok(app.includes("const chartColors=defaultChartColors;"));
  assert.ok(html.includes('dataset.theme=theme'));
  assert.ok(html.includes('osrshub-theme'));
  assert.ok(html.includes('saved==="graphite"'));
  assert.ok(html.includes('theme==="light"||theme==="frost"||theme==="ivory"?"light":"dark"'));
  for (const theme of ["ivory", "ink", "watched", "dark", "aurora", "void", "frost", "opera", "light"]) assert.ok(html.includes(theme));
});

test("Watchlist price movement feedback is more visible and respects reduced motion", () => {
  assert.ok(styles.includes(".td-watch-price.priceFlash-up"));
  assert.ok(styles.includes(".td-watch-price.priceFlash-down"));
  assert.ok(styles.includes("@media(prefers-reduced-motion:reduce)"));
});

test("Mobile terminal scanner tabs and bottom navigation have bounded sticky/fixed layout", () => {
  assert.ok(styles.includes(".td-scanner-tabs{position:sticky!important;top:58px!important"));
  assert.ok(styles.includes(".mobileNav{position:fixed!important"));
});

test("R51 theme repair forces readable Terminal surfaces and high-contrast Paper profit values", () => {
  assert.ok(styles.includes('html[data-theme="frost"] .tradingTerminal :is('));
  assert.ok(styles.includes('html[data-theme="opera"] .tradingTerminal :is('));
  assert.ok(styles.includes('html[data-theme="light"] .tradingTerminal .green'));
  assert.ok(styles.includes("color:#087447!important"));
});

test("R52 adds persistent buy/sell graph colour controls and resets to theme defaults", () => {
  assert.ok(app.includes('aria-label="Buy line colour"'));
  assert.ok(app.includes('aria-label="Sell line colour"'));
  assert.ok(app.includes("osrshub-terminal-buy-color"));
  assert.ok(app.includes("osrshub-terminal-sell-color"));
  assert.ok(app.includes("Reset colours"));
  assert.ok(styles.includes('html[data-theme="frost"] .app :is('));
  assert.ok(styles.includes('html[data-theme="opera"] .app :is('));
});

test("R53 includes accessible, reduced-motion-aware visual effects", () => {
  assert.ok(styles.includes("@keyframes ohFadeUp"));
  assert.ok(styles.includes("@keyframes ohPriceUp"));
  assert.ok(styles.includes("@keyframes ohShimmer"));
  assert.ok(styles.includes("@media(prefers-reduced-motion:reduce)"));
});

test("R53 graph colour pickers do not trigger React state updates on every drag event", () => {
  assert.ok(app.includes("defaultValue={chartColors.buy}"));
  assert.ok(app.includes("onBlur={e=>{const next=e.currentTarget.value;if(next!==chartColors.buy)setChartBuyColor(next)}}"));
  assert.ok(app.includes("defaultValue={chartColors.sell}"));
  assert.ok(app.includes("onBlur={e=>{const next=e.currentTarget.value;if(next!==chartColors.sell)setChartSellColor(next)}}"));
});

test("R54 Trading Terminal displays and sorts after-tax margin multiplied by GE item limit", () => {
  assert.ok(app.includes('["limitProfit","Margin × item limit"]'));
  assert.ok(app.includes("item.margin*Number(item.limit)"));
  assert.ok(app.includes('sortKey==="limitProfit"?Number(x.margin||0)*Math.max(0,Number(x.limit)||0)'));
});

test("R54 terminal profiles save immediately and maximum price participates in filtering", () => {
  assert.ok(app.includes('localStorage.setItem("osrshub-terminal-profiles",JSON.stringify(next))'));
  assert.ok(app.includes("[valid,tableQuery,category,minVolume,minMargin,maxPrice,sortKey,sortDir,scannerTab,quickFilter]"));
  assert.ok(app.includes('setMaxPrice(profile.maxPrice||"")'));
});

test("R55 keeps Potential Profit and ROI as separate named Terminal columns", () => {
  assert.ok(app.includes('["limitProfit","Potential Profit"]'));
  assert.ok(app.includes('["roi","ROI"]'));
  assert.ok(styles.includes(".tradingTerminal .td-market-table th:nth-child(5)"));
  assert.ok(styles.includes(".tradingTerminal .td-market-table th:nth-child(6)"));
});
