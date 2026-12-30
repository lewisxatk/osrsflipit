import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const main = read("../src/main.jsx");
const boot = read("../index.html");
const system = read("../src/design-system.css");
const tokens = read("../src/layout-refresh.css");

test("the app uses one ordered global design-system entry point", () => {
  assert.match(main, /import "\.\/design-system\.css"/);
  for (const legacy of ["styles.css", "upgrade.css", "osrshub2.css", "watched-redesign.css", "layout-refresh.css"]) {
    assert.ok(system.includes(`@import "./${legacy}";`), `missing ${legacy} in global cascade`);
    assert.ok(!main.includes(`import "./${legacy}";`), `legacy layer ${legacy} is still imported directly`);
  }
});

test("only Ivory and Ink are valid persisted appearance preferences and apply before paint", () => {
  assert.match(main, /saved==="ink"\|\|saved==="dark"\|\|saved==="graphite"\?"ink":"ivory"/);
  assert.match(main, /document\.documentElement\.dataset\.theme=theme/);
  assert.match(main, /localStorage\.setItem\("osrsflipit-theme",JSON\.stringify\(theme\)\)/);
  assert.match(boot, /var theme="ivory"/);
  assert.match(boot, /saved==="ink"\|\|saved==="dark"\|\|saved==="graphite"\?"ink":"ivory"/);
  assert.doesNotMatch(main, /dataset\.theme="watched"/);
});

