// Take the README screenshots: the real card in headless Chromium, with a
// fake thermostat and the colours of an HA-LCARS theme.
//
//   npm i --no-save playwright && npx playwright install chromium
//   node scripts/screenshots.mjs [--out docs] [--card dist/ha-lcars-thermostat-card.js] [--themes lcars.yaml]
//
// The themes come from HA-LCARS's lcars.yaml, downloaded unless --themes
// names a local copy. The card's font, Antonio, comes from Google Fonts.

import { readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const THEMES_URL = 'https://raw.githubusercontent.com/th3jesta/ha-lcars/master/themes/lcars.yaml';
const CARD_WIDTH = 620;

const { values: args } = parseArgs({
  options: {
    out: { type: 'string', default: 'docs' },
    card: { type: 'string', default: 'dist/ha-lcars-thermostat-card.js' },
    themes: { type: 'string' },
  },
});

/* --- the thermostat -------------------------------------------------------- */

const THERMOSTAT = {
  entity_id: 'climate.home',
  state: 'heat_cool',
  last_updated: '1',
  attributes: {
    friendly_name: 'Home',
    hvac_modes: ['heat_cool', 'heat', 'cool', 'dry', 'fan_only', 'off'],
    hvac_action: 'idle',
    current_temperature: 66,
    current_humidity: 58,
    target_temp_low: 62,
    target_temp_high: 74,
    target_temp_step: 1,
    min_temp: 45,
    max_temp: 95,
    fan_modes: ['superquiet', 'quiet', 'low', 'powerful', 'superpowerful', 'auto'],
    fan_mode: 'auto',
  },
};

/** The screenshots: file name, HA-LCARS theme and card config. */
const SHOTS = [
  { file: 'layout-default.png', theme: 'LCARS Picard II', config: {} },
  { file: 'layout-compact.png', theme: 'LCARS TNG', config: { layout: 'compact' } },
  { file: 'layout-frame-right.png', theme: 'LCARS Kronos', config: { frame: 'right' } },
  { file: 'layout-frameless.png', theme: 'LCARS Classic', config: { frame: false } },
];

/* --- HA-LCARS themes ------------------------------------------------------- */

/**
 * The CSS variables of one theme in lcars.yaml, dark mode. Reads only what
 * the card needs: the shared colour block (`&lcars-variables`), the theme's
 * own top-level keys, and its `modes: dark:` keys. This is not a YAML parser.
 */
export function themeVariables(yaml, theme) {
  const lines = yaml.split('\n');
  const vars = {};
  const take = (line, indent) => {
    // A value is a "quoted string" or runs up to a # comment.
    const m = line.match(new RegExp(`^ {${indent}}([a-z][\\w-]*):\\s*("[^"]*"|[^#]*?)\\s*(?:#.*)?$`));
    if (m && m[2] && !m[2].startsWith('&')) vars[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  };
  const block = (start) => {
    const out = [];
    for (let i = start + 1; i < lines.length && !/^\S/.test(lines[i]); i++) out.push(lines[i]);
    return out;
  };
  const shared = lines.findIndex((l) => l.includes('&lcars-variables'));
  if (shared < 0) throw new Error('lcars.yaml: no &lcars-variables block');
  for (const l of block(shared)) take(l, 2);
  const own = lines.indexOf(`${theme}:`);
  if (own < 0) throw new Error(`lcars.yaml: no theme named ${theme}`);
  let mode = null;
  for (const l of block(own)) {
    if (/^ {4}\w+:\s*$/.test(l)) mode = l.trim().slice(0, -1);
    else if (/^ {2}\S/.test(l)) mode = null;
    if (mode === null) take(l, 2);
    else if (mode === 'dark') take(l, 6);
  }
  return vars;
}

/* --- run ------------------------------------------------------------------- */

const yaml = args.themes ? readFileSync(args.themes, 'utf8') : await (await fetch(THEMES_URL)).text();
const card = readFileSync(resolve(args.card), 'utf8');
mkdirSync(args.out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: CARD_WIDTH + 100, height: 900 }, deviceScaleFactor: 1 });
await page.setContent(`<!doctype html>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Antonio:wght@400;700&display=block">
  <style>body { margin:0; background:#000; } #shot { width:${CARD_WIDTH}px; padding:8px; background:var(--lcars-background-color, #000); }</style>
  <div id="shot"></div>`);
await page.addScriptTag({ type: 'module', content: card });
await page.waitForFunction(() => customElements.get('ha-lcars-thermostat-card'));

for (const shot of SHOTS) {
  const vars = themeVariables(yaml, shot.theme);
  await page.evaluate(
    ({ vars, config, thermostat }) => {
      const box = document.getElementById('shot');
      box.removeAttribute('style');
      for (const [k, v] of Object.entries(vars)) box.style.setProperty(`--${k}`, v);
      box.replaceChildren();
      const el = document.createElement('ha-lcars-thermostat-card');
      el.setConfig({ entity: thermostat.entity_id, name: 'Environmental Controls', ...config });
      el.hass = {
        states: { [thermostat.entity_id]: thermostat },
        config: { unit_system: { temperature: '°F' } },
        callService: async () => {},
      };
      box.append(el);
    },
    { vars, config: shot.config, thermostat: THERMOSTAT },
  );
  await page.evaluate(() => document.fonts.ready);
  // The card sizes its mode buttons after the next frame.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.locator('#shot').screenshot({ path: `${args.out}/${shot.file}` });
  console.log(`${args.out}/${shot.file}  ${shot.theme}`);
}

await browser.close();
