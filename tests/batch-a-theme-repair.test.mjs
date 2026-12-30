
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const repair = read("../src/batch-a-repair.css");
const main = read("../src/main.jsx");
const system = read("../src/design-system.css");

test("Batch A repair layer loads after the existing design system", () => {
  assert.ok(system.indexOf('@import "./ivory-ink.css";') < system.indexOf('@import "./batch-a-repair.css";'));
});
test("all themes share the same UI and display font stacks", () => {
  assert.match(repair, /html\[data-theme\] body/);
  assert.match(repair, /html\[data-theme\] :where\(h1,h2,h3,h4/);
  assert.match(repair, /--hub-font-ui:Inter/);
  assert.match(repair, /--hub-font-display:Inter/);
});
test("Ivory and Ink repair Market Pulse, Market Events and search surfaces", () => {
  for (const selector of [".marketPulse", ".marketEvents", ".pulseMain", ".pulseMetric", ".pulseMeter", ".eventsToggle", ".searchWithSuggestions"]) {
    assert.ok(repair.includes(selector), `missing ${selector}`);
  }
  assert.match(repair, /html\[data-theme="ivory"\] \.toolbar \.search input/);
  assert.match(repair, /html\[data-theme="ink"\] \.toolbar \.search input/);
});
test("Quick Tools and footer use the semantic theme palette without development copy", () => {
  assert.match(repair, /html\[data-theme="ivory"\] \.quickToolsLauncher/);
  assert.match(repair, /html\[data-theme="ink"\] \.quickToolsLauncher/);
  assert.match(repair, /html\[data-theme="ivory"\] \.siteFooter/);
  assert.match(repair, /html\[data-theme="ink"\] \.siteFooter/);
  assert.doesNotMatch(main, /Still in development/);
  assert.doesNotMatch(main, /Taylor is cute/);
  assert.match(main, /Grand Exchange market intelligence/);
});
test("keyboard focus remains visible and reduced motion is respected", () => {
  assert.match(repair, /:focus-visible/);
  assert.match(repair, /prefers-reduced-motion:reduce/);
});
