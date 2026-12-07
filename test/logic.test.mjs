import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  VERSION,
  barView,
  colorFor,
  cssValue,
  narrowRange,
  pillMinWidth,
  hasViewToggle,
  humidityLimits,
  adjustRange,
  adjustSingle,
  decimalsForStep,
  filterOptions,
  frameSide,
  orientationOf,
  percent,
  prettyName,
  selectedStyle,
  setpointMode,
  snap,
  sortHvacModes,
  temperatureLimits,
  ticks,
} from '../dist/ha-lcars-thermostat-card.js';

const LIM = { step: 0.5, min: 64, max: 75 };

test('setpointMode detects dual, single and none', () => {
  assert.equal(setpointMode({ target_temp_low: 65, target_temp_high: 67 }), 'dual');
  assert.equal(setpointMode({ temperature: 21, target_temp_low: null, target_temp_high: null }), 'single');
  assert.equal(setpointMode({ temperature: null }), 'none');
  assert.equal(setpointMode(undefined), 'none');
});

test('snap rounds onto the step grid counted from min', () => {
  assert.equal(snap(65.3, 0.5, 64), 65.5);
  assert.equal(snap(65.2, 0.5, 64), 65);
  assert.equal(snap(21.06, 0.1, 7), 21.1);
  assert.equal(snap(70.4, 1, 45), 70);
});

test('decimalsForStep', () => {
  assert.equal(decimalsForStep(0.5), 1);
  assert.equal(decimalsForStep(1), 0);
  assert.equal(decimalsForStep(0.25), 2);
});

test('adjustRange raises heat and pushes cool when they would cross', () => {
  assert.deepEqual(adjustRange(65, 67, 'low', 65.5, LIM), { low: 65.5, high: 67 });
  assert.deepEqual(adjustRange(66.5, 67, 'low', 67.5, LIM), { low: 67.5, high: 67.5 });
  assert.deepEqual(adjustRange(65, 67, 'high', 64.5, LIM), { low: 64.5, high: 64.5 });
});

test('adjustRange keeps a minimum gap between heat and cool', () => {
  const lim = { ...LIM, gap: 2 };
  assert.deepEqual(adjustRange(65, 67, 'low', 66, lim), { low: 66, high: 68 });
  assert.deepEqual(adjustRange(65, 67, 'high', 66, lim), { low: 64, high: 66 });
  // At the top of the range, heat stops where cool can still fit above it.
  assert.deepEqual(adjustRange(72, 74, 'low', 80, lim), { low: 73, high: 75 });
});

test('adjustRange clamps to the entity limits', () => {
  assert.deepEqual(adjustRange(64, 67, 'low', 60, LIM), { low: 64, high: 67 });
  assert.deepEqual(adjustRange(65, 75, 'high', 80, LIM), { low: 65, high: 75 });
});

test('adjustSingle clamps and snaps', () => {
  assert.equal(adjustSingle(80, LIM), 75);
  assert.equal(adjustSingle(63, LIM), 64);
  assert.equal(adjustSingle(70.26, LIM), 70.5);
});

test('temperatureLimits: config wins, then attributes, then unit defaults', () => {
  assert.deepEqual(temperatureLimits({ min_temp: 64, max_temp: 75, target_temp_step: 0.5 }, {}, '°F'), {
    step: 0.5,
    min: 64,
    max: 75,
  });
  assert.deepEqual(temperatureLimits({ min_temp: 64, max_temp: 75 }, { step: 1, max: 72 }, '°F'), {
    step: 1,
    min: 64,
    max: 72,
  });
  assert.deepEqual(temperatureLimits({}, {}, '°C'), { step: 0.5, min: 7, max: 35 });
  assert.deepEqual(temperatureLimits({}, {}, '°F'), { step: 1, min: 45, max: 95 });
});

test('ticks stay at or under the label budget', () => {
  assert.deepEqual(ticks(64, 75, 12), [64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75]);
  assert.deepEqual(ticks(7, 35, 12), [10, 15, 20, 25, 30, 35]);
  assert.ok(ticks(45, 95, 6).length <= 6);
});

test('percent maps onto 0..100 and clamps', () => {
  assert.equal(percent(64, 64, 75), 0);
  assert.equal(percent(75, 64, 75), 100);
  assert.equal(percent(90, 64, 75), 100);
});

test('filterOptions: all by default, ordered by config, false hides', () => {
  const modes = ['fan_only', 'cool', 'heat_cool', 'off', 'heat', 'auto'];
  assert.deepEqual(filterOptions(modes, undefined), modes);
  assert.deepEqual(filterOptions(modes, ['off', 'heat_cool', 'auto', 'not_supported']), ['off', 'heat_cool', 'auto']);
  assert.deepEqual(filterOptions(modes, false), []);
  assert.deepEqual(sortHvacModes(modes), ['heat_cool', 'auto', 'heat', 'cool', 'fan_only', 'off']);
});

test('prettyName uses overrides, built-ins, then upper case', () => {
  assert.equal(prettyName('heat_cool'), 'HEAT·COOL');
  assert.equal(prettyName('Anti Freeze'), 'ANTI FREEZE');
  assert.equal(prettyName('eco', { eco: 'ECONOMY' }), 'ECONOMY');
});

test('barView: dry forces humidity, auto toggles, other modes stay on temperature', () => {
  const a = { humidity: 55, target_temp_low: 65, target_temp_high: 67 };
  assert.equal(barView('dry', a), 'humidity');
  assert.equal(barView('auto', a), 'temperature');
  assert.equal(barView('auto', a, {}, 'humidity'), 'humidity');
  assert.equal(barView('heat_cool', a, {}, 'humidity'), 'temperature');
  assert.equal(barView('cool', a), 'temperature');
});

test('barView: no target humidity means temperature everywhere', () => {
  assert.equal(barView('dry', { temperature: 21 }), 'temperature');
  assert.equal(hasViewToggle('auto', { temperature: 21 }), false);
});

test('barView and hasViewToggle follow configured modes', () => {
  const a = { humidity: 50 };
  const cfg = { humidity_modes: ['dry', 'fan_only'], humidity_toggle_modes: ['auto', 'heat_cool'] };
  assert.equal(barView('fan_only', a, cfg), 'humidity');
  assert.equal(hasViewToggle('heat_cool', a, cfg), true);
  assert.equal(hasViewToggle('dry', a, cfg), false);
  assert.equal(hasViewToggle('auto', a), true);
  assert.equal(hasViewToggle('heat', a), false);
});

test('humidityLimits: config step, entity range, defaults', () => {
  assert.deepEqual(humidityLimits({ min_humidity: 30, max_humidity: 99 }), { step: 1, min: 30, max: 99 });
  assert.deepEqual(humidityLimits({ target_humidity_step: 5 }, {}), { step: 5, min: 30, max: 99 });
  assert.deepEqual(humidityLimits({}, { humidity_step: 2 }), { step: 2, min: 30, max: 99 });
});

test('pillMinWidth grows with the longest name and has a floor', () => {
  assert.equal(pillMinWidth(['OFF', 'HEAT']), 64);
  assert.equal(pillMinWidth(['HEAT·COOL', 'OFF']), 79);
  assert.ok(pillMinWidth(['SUPERPOWERFUL']) > pillMinWidth(['HEAT·COOL']));
  assert.equal(pillMinWidth([]), 64);
});

test('package.json and the card report the same version', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
  assert.equal(pkg.version, VERSION);
});

test('temperatureLimits: config narrows the entity range but never widens it', () => {
  const a = { min_temp: 64, max_temp: 75 };
  assert.deepEqual(temperatureLimits(a, { min: 66, max: 72 }, '°F'), { step: 1, min: 66, max: 72 });
  assert.deepEqual(temperatureLimits(a, { min: 50, max: 90 }, '°F'), { step: 1, min: 64, max: 75 });
  assert.deepEqual(temperatureLimits(a, { min: 74, max: 66 }, '°F'), { step: 1, min: 64, max: 75 });
});

test('narrowRange ignores empty values and ranges that leave nothing', () => {
  assert.deepEqual(narrowRange(30, 99, undefined, null), { min: 30, max: 99 });
  assert.deepEqual(narrowRange(30, 99, '', 60), { min: 30, max: 60 });
  assert.deepEqual(narrowRange(30, 99, 99, 120), { min: 30, max: 99 });
});

test('humidityLimits: humidity_min and humidity_max narrow the entity range', () => {
  const a = { min_humidity: 30, max_humidity: 99 };
  assert.deepEqual(humidityLimits(a, { humidity_min: 40, humidity_max: 60 }), { step: 1, min: 40, max: 60 });
  assert.deepEqual(humidityLimits(a, { humidity_min: 10, humidity_max: 100 }), { step: 1, min: 30, max: 99 });
});

test('frameSide keeps true and unset as left and false as no frame', () => {
  assert.equal(frameSide(undefined), 'left');
  assert.equal(frameSide(true), 'left');
  assert.equal(frameSide('left'), 'left');
  assert.equal(frameSide('right'), 'right');
  assert.equal(frameSide(false), null);
  assert.equal(frameSide('none'), null);
});

test('colorFor: config, then built-in, then the default', () => {
  assert.equal(colorFor('heat', { colors: { heat: 'red' } }), 'red');
  assert.match(colorFor('heat', {}), /--lcars-orange/);
  assert.equal(colorFor('eco', { colors: { eco: '#0f0' } }), '#0f0');
  assert.equal(colorFor('not_a_key', {}), colorFor('heat_cool', {}));
});

test('colorFor ignores inherited properties such as constructor', () => {
  const dflt = colorFor('heat_cool', {});
  for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.equal(colorFor(key, {}), dflt, `${key} without colors`);
    assert.equal(colorFor(key, { colors: {} }), dflt, `${key} with colors`);
  }
  assert.equal(colorFor('constructor', { colors: { constructor: 'gold' } }), 'gold', 'unless configured');
});

test('selectedStyle: the theme colour for a selected item, whatever the mode', () => {
  const theme =
    '--c:var(--lcars-ui-tertiary, var(--lcars-red, #dd4444));--t:var(--lcars-ui-tertiary-text, var(--lcars-text-dark, #000))';
  for (const key of ['heat', 'cool', 'heat_cool', 'off', 'eco', null, 'constructor']) {
    assert.equal(selectedStyle(key, {}), theme, String(key));
  }
  assert.equal(selectedStyle('heat', { colors: { heat: 'red' } }), '--c:red', 'a colour for the value comes first');
  assert.equal(selectedStyle('cool', { colors: { heat: 'red' } }), theme, 'only for that value');
  assert.equal(selectedStyle('cool', { colors: { selected: 'gold' } }), '--c:gold', 'then colors.selected');
  assert.equal(selectedStyle(null, { colors: { selected: 'gold' } }), '--c:gold', 'also for a button without a value');
  assert.equal(selectedStyle('heat', { colors: { heat: 'red', selected: 'gold' } }), '--c:red');
  assert.equal(selectedStyle('x', { colors: { x: 'red;}' } }), '--c:red', 'made safe like other colours');
});

test('cssValue keeps colours and removes what could end the value or attribute', () => {
  assert.equal(cssValue('#ff7700'), '#ff7700');
  assert.equal(cssValue('rgb(10, 20, 30)'), 'rgb(10, 20, 30)');
  assert.equal(cssValue('var(--lcars-orange, #f70)'), 'var(--lcars-orange, #f70)');
  assert.equal(cssValue('red; position: fixed'), 'red position: fixed');
  assert.equal(cssValue('red" onclick="x'), 'red onclick=x');
  assert.equal(cssValue('</style><b>'), '/styleb');
  assert.equal(cssValue(undefined), '');
});

test('orientationOf: horizontal and vertical, anything else is default', () => {
  assert.equal(orientationOf({ orientation: 'horizontal' }), 'horizontal');
  assert.equal(orientationOf({ orientation: 'vertical' }), 'vertical');
  assert.equal(orientationOf({ orientation: 'default' }), 'default');
  assert.equal(orientationOf({ orientation: 'sideways' }), 'default');
  assert.equal(orientationOf({}), 'default');
  assert.equal(orientationOf(undefined), 'default');
});
