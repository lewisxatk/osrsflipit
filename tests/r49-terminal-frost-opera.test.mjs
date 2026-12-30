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

test("Ivory and Ink are the only selectable persistent appearance themes", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.ok(app.includes('safeRead("osrsflipit-theme",safeRead("osrshub-theme","ivory"))'));
  assert.ok(app.includes('saved==="ink"||saved==="dark"||saved==="graphite"?"ink":"ivory"'));
  assert.ok(app.includes('document.documentElement.dataset.theme=theme'));
  assert.ok(app.includes('aria-pressed={theme==="ivory"}'));
  assert.ok(app.includes('aria-pressed={theme==="ink"}'));
  assert.doesNotMatch(app, /aria-pressed=\{theme==="(?:watched|dark|aurora|void|frost|opera|light)"\}/);
  assert.ok(html.includes('var theme="ivory"'));
  assert.ok(html.includes('dataset.theme=theme'));
  assert.ok(html.includes('theme==="ivory"?"light":"dark"'));
});

\ntest("Trading Terminal maps Ivory and Ink to matching terminal palettes", () => {\n  assert.ok(app.includes('ivory:"light",ink:"graphite"'));\n});\n
test("Trading Terminal chart colours follow Ivory/Ink palettes and saved custom colours", () => {\n  assert.ok(app.includes('theme==="light"?{buy:"#28694e",sell:"#7f4549",grid:"#ded8ce"}:{buy:"#78b393",sell:"#c18486",grid:"#403a33"}'));\n  assert.ok(app.includes("chartBuyColor||defaultChartColors.buy"));\n  assert.ok(app.includes("chartSellColor||defaultChartColors.sell"));\n});\n