// Take the README screenshots in docs/: the real card in headless Chromium, with a
// fake thermostat and the colours of an HA-LCARS theme.
//
//   npm i --no-save playwright && npx playwright install chromium
//   node scripts/screenshots.mjs [--out docs] [--card dist/ha-lcars-thermostat-card.js] [--themes lcars.yaml] [--check]
//
// The themes come from HA-LCARS's lcars.yaml, downloaded unless --themes
// names a local copy. The card's font, Antonio, comes from Google Fonts.
//
// --check also takes CHECK_SHOTS, more states that the README does not show.
// Take them with two versions of the card (--card, --out) and compare the
// files to see whether a change moved any pixels.

import { readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const THEMES_URL = 'https://raw.githubusercontent.com/th3jesta/ha-lcars/master/themes/lcars.yaml';
/** Card width in pixels, unless a shot gives its own: close to a tablet dashboard. */
const CARD_WIDTH = 620;

const { values: args } = parseArgs({
  options: {
    out: { type: 'string', default: 'docs' },
    card: { type: 'string', default: 'dist/ha-lcars-thermostat-card.js' },
    themes: { type: 'string' },
    check: { type: 'boolean', default: false },
  },
});

/* --- the thermostat -------------------------------------------------------- */

const THERMOSTAT = {
  entity_id: 'climate.home',
  state: 'heat_cool',
  last_updated: '1',
  attributes: {
    friendly_name: 'Home',
    hvac_modes: ['heat_cool', 'heat', 'cool', 'auto', 'dry', 'fan_only', 'off'],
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

/**
 * The README screenshots: file name, HA-LCARS theme and card config, and
 * optionally the card's width and changes to the thermostat (state, attributes).
 */
const SHOTS = [
  { file: 'layout-default.png', theme: 'LCARS Picard I', config: {} },
  { file: 'layout-horizontal.png', theme: 'LCARS TNG', config: { orientation: 'horizontal' }, width: 1000 },
  { file: 'layout-vertical.png', theme: 'LCARS Picard I', config: { orientation: 'vertical' }, width: 320 },
  { file: 'layout-compact.png', theme: 'LCARS TNG', config: { layout: 'compact' } },
  { file: 'layout-frame-right.png', theme: 'LCARS Picard I', config: { frame: 'right' } },
  { file: 'layout-frameless.png', theme: 'LCARS TNG', config: { frame: false } },
  { file: 'auto-humidity-switch.png', theme: 'LCARS TNG', config: {}, state: 'auto', attributes: { humidity: 45 } },
  { file: 'humidity.png', theme: 'LCARS Picard I', config: {}, state: 'dry', attributes: { humidity: 45 } },
  {
    file: 'single-setpoint.png',
    theme: 'LCARS TNG',
    config: { frame: 'right' },
    state: 'heat',
    attributes: { hvac_action: 'heating', target_temp_low: null, target_temp_high: null, temperature: 68 },
  },
];

/** More states, for comparing two versions of the card (--check). */
const CHECK_SHOTS = [
  { file: 'check-compact-frameless.png', theme: 'LCARS Default', config: { layout: 'compact', frame: false } },
  {
    file: 'check-vertical-dry.png',
    theme: 'LCARS Default',
    config: { orientation: 'vertical', frame: 'right' },
    state: 'dry',
    attributes: { humidity: 45 },
    width: 320,
  },
  {
    file: 'check-vertical-auto.png',
    theme: 'LCARS Default',
    config: { orientation: 'vertical' },
    state: 'auto',
    attributes: { humidity: 45 },
    width: 320,
  },
  {
    file: 'check-vertical-single.png',
    theme: 'LCARS Default',
    config: { orientation: 'vertical' },
    state: 'heat',
    attributes: { hvac_action: 'heating', target_temp_low: null, target_temp_high: null, temperature: 68 },
    width: 320,
  },
  {
    file: 'check-vertical-compact.png',
    theme: 'LCARS Default',
    config: { orientation: 'vertical', layout: 'compact' },
    width: 320,
  },
  {
    file: 'check-horizontal-compact.png',
    theme: 'LCARS Default',
    config: { orientation: 'horizontal', layout: 'compact' },
    width: 1000,
  },
  {
    file: 'check-horizontal-narrow.png',
    theme: 'LCARS Default',
    config: { orientation: 'horizontal' },
    state: 'auto',
    attributes: { humidity: 45 },
    width: 620,
  },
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

const shots = args.check ? [...SHOTS, ...CHECK_SHOTS] : SHOTS;
const widest = Math.max(...shots.map((s) => s.width ?? CARD_WIDTH));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: widest + 100, height: 1200 }, deviceScaleFactor: 1 });
await page.setContent(`<!doctype html>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Antonio:wght@400;700&display=block">
  <style>body { margin:0; background:#000; } #shot { display:inline-block; padding:8px; background:var(--lcars-background-color, #000); }</style>
  <div id="shot"></div>`);
await page.addScriptTag({ type: 'module', content: card });
await page.waitForFunction(() => customElements.get('ha-lcars-thermostat-card'));

for (const shot of shots) {
  const vars = themeVariables(yaml, shot.theme);
  const thermostat = {
    ...THERMOSTAT,
    state: shot.state ?? THERMOSTAT.state,
    attributes: { ...THERMOSTAT.attributes, ...shot.attributes },
  };
  await page.evaluate(
    ({ vars, config, thermostat, width }) => {
      const box = document.getElementById('shot');
      box.removeAttribute('style');
      for (const [k, v] of Object.entries(vars)) box.style.setProperty(`--${k}`, v);
      box.style.width = `${width}px`;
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
    { vars, config: shot.config, thermostat, width: shot.width ?? CARD_WIDTH },
  );
  await page.evaluate(() => document.fonts.ready);
  // The card sizes its mode buttons after the next frame.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.locator('#shot').screenshot({ path: `${args.out}/${shot.file}` });
  console.log(`${args.out}/${shot.file}  ${shot.theme}`);
}

await browser.close();
