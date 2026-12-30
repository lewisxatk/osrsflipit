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

test("appearance preference is persisted, validated and applied before the app paints", () => {
  for (const theme of ["watched", "dark", "aurora", "void", "frost", "opera", "light"]) {
    assert.ok(main.includes(`"${theme}"`));
    assert.ok(boot.includes(`"${theme}"`));
  }
  assert.match(main, /useState\(\(\)=>\{const saved=safeRead\("osrsflipit-theme"/);
  assert.match(main, /document\.documentElement\.dataset\.theme=theme/);
  assert.match(main, /localStorage\.setItem\("osrsflipit-theme",JSON\.stringify\(theme\)\)/);
  assert.doesNotMatch(main, /dataset\.theme="watched"/);
});

test("primary, desktop and mobile navigation expose active state and menu controls", () => {
  assert.match(main, /aria-label="Primary navigation"/);
  assert.match(main, /aria-label="OSRS Hub workspace navigation"/);
  assert.match(main, /aria-label="Mobile primary navigation"/);
  assert.match(main, /aria-expanded=\{extrasOpen\}/);
  assert.match(main, /aria-expanded=\{mobileMoreOpen\}/);
  assert.match(main, /aria-current=\{tab===/);
  assert.match(main, /setMobileMoreOpen\(false\)/);
  assert.match(main, /if\(e\.key==="Escape"\)/);
});

test("appearance selector has accessible options and shared responsive styling", () => {
  assert.match(main, /aria-label="Choose appearance"/);
  assert.match(main, /aria-pressed=\{theme==="watched"\}/);
  assert.match(main, /aria-pressed=\{theme==="dark"\}/);
  assert.match(main, /aria-pressed=\{theme==="aurora"\}/);
  assert.match(main, /aria-pressed=\{theme==="void"\}/);
  assert.match(main, /aria-pressed=\{theme==="frost"\}/);
  assert.match(main, /aria-pressed=\{theme==="opera"\}/);
  assert.match(main, /aria-pressed=\{theme==="light"\}/);
  for (const selector of [".hubAppearanceMenu", ".hubAppearanceOption", ".desktopHubSidebar", ".mobileNav", ".mobileMore"]) {
    assert.ok(tokens.includes(selector), `missing responsive design selector ${selector}`);
  }
  assert.match(tokens, /prefers-reduced-motion/);
  assert.match(tokens, /forced-colors/);
  assert.match(tokens, /@media\(min-width:1367px\)\{\s*html\[data-theme\] \.mobileNav\{display:none!important\}/);
  assert.match(tokens, /@media\(max-width:1100px\)\{\s*html\[data-theme\] \.mobileNav\{display:flex!important\}/);
  assert.match(tokens, /@media\(min-width:701px\) and \(max-width:1366px\) and \(pointer:coarse\)\{\s*html\[data-theme\] \.mobileNav\{display:flex!important\}/);
  assert.match(tokens, /@media\(max-width:1100px\) and \(min-width:701px\)\{\s*html\[data-theme\] \.nav \.navlinks\{display:none!important\}/);
  assert.match(tokens, /@media\(max-width:700px\)\{\s*html\[data-theme\] \.nav \.navlinks\{display:none!important\}/);
  assert.ok(tokens.includes('html[data-theme="watched"] .nav>.loginButton{display:flex!important;'));
  for (const theme of ["dark", "aurora", "void", "frost", "opera", "light"]) {
    assert.ok(tokens.includes(`html[data-theme="${theme}"]{`), `missing ${theme} palette bridge`);
  }
});
