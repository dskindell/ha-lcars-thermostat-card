// Render tests: build the real card in a simulated browser, with fake
// thermostats, and check what it draws and which actions it calls.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

let card; // tag name, set once the module has loaded

before(async () => {
  GlobalRegistrator.register();
  // The card only defines its elements when a browser is present, so load it
  // after the simulated browser is registered.
  await import('../dist/ha-lcars-thermostat-card.js');
  card = 'ha-lcars-thermostat-card';
});

after(async () => {
  await GlobalRegistrator.unregister();
});

const DUAL = {
  entity_id: 'climate.test',
  state: 'heat_cool',
  last_updated: '1',
  attributes: {
    friendly_name: 'Test',
    hvac_modes: ['off', 'heat', 'cool', 'heat_cool', 'auto', 'dry', 'fan_only'],
    hvac_action: 'idle',
    current_temperature: 66,
    target_temp_low: 65,
    target_temp_high: 70,
    target_temp_step: 0.5,
    min_temp: 60,
    max_temp: 80,
    current_humidity: 50,
    humidity: 45,
    min_humidity: 30,
    max_humidity: 99,
    preset_modes: ['none', 'eco', 'away'],
    preset_mode: 'none',
    fan_modes: ['auto', 'low', 'high'],
    fan_mode: 'auto',
  },
};

const SINGLE = {
  entity_id: 'climate.furnace',
  state: 'heat',
  last_updated: '1',
  attributes: {
    friendly_name: 'Furnace',
    hvac_modes: ['off', 'heat'],
    hvac_action: 'heating',
    current_temperature: 64,
    temperature: 68,
    min_temp: 45,
    max_temp: 95,
  },
};

function fakeHass(...states) {
  const calls = [];
  return {
    calls,
    states: Object.fromEntries(states.map((s) => [s.entity_id, s])),
    config: { unit_system: { temperature: '°F' } },
    callService: async (domain, service, data) => {
      calls.push({ domain, service, data });
    },
  };
}

function withState(base, state, attrs = {}) {
  return { ...base, state, last_updated: String(Math.random()), attributes: { ...base.attributes, ...attrs } };
}

function mount(config, hass) {
  const el = document.createElement(card);
  el.setConfig({ debounce: 0, ...config });
  el.hass = hass;
  document.body.appendChild(el);
  return el;
}

const $ = (el, sel) => el.shadowRoot.querySelector(sel);
const $$ = (el, sel) => [...el.shadowRoot.querySelectorAll(sel)];
const text = (el, sel) => $$(el, sel).map((n) => n.textContent.trim());
const tick = () => new Promise((r) => setTimeout(r, 5));

test('setConfig rejects missing and non-climate entities', () => {
  const el = document.createElement(card);
  assert.throws(() => el.setConfig({}), /entity is required/);
  assert.throws(() => el.setConfig({ entity: 'light.kitchen' }), /climate entity/);
});

test('dual setpoints: heat and cool steppers, bar, NOW marker and all modes', () => {
  const el = mount({ entity: 'climate.test' }, fakeHass(DUAL));
  assert.deepEqual(text(el, '.stepper .slabel'), ['HEAT', 'COOL']);
  assert.ok($(el, '.bar .now'), 'NOW marker on the bar');
  assert.equal($$(el, '.pills [data-group="hvac_modes"]').length, 7, 'every HVAC mode is a button');
  assert.equal($(el, '[data-group="hvac_modes"].on').dataset.value, 'heat_cool');
  assert.match($(el, '[data-group="hvac_modes"].on').getAttribute('style'), /--c:var\(--lcars-ui-tertiary/);
  assert.ok(!$(el, '[data-which="humidity"]'), 'no humidity stepper outside dry and auto');
  assert.ok(!$(el, '.viewtoggle'), 'no TEMP / HUMIDITY switch outside auto');
});

test('▲ on heat sends one set_temperature with both setpoints', async () => {
  const hass = fakeHass(DUAL);
  const el = mount({ entity: 'climate.test' }, hass);
  $(el, '[data-which="low"][data-dir="1"]').click();
  await tick();
  assert.deepEqual(hass.calls, [
    {
      domain: 'climate',
      service: 'set_temperature',
      data: { entity_id: 'climate.test', target_temp_low: 65.5, target_temp_high: 70 },
    },
  ]);
});

test('taps are collected and sent once after the debounce', async () => {
  const hass = fakeHass(DUAL);
  const el = mount({ entity: 'climate.test', debounce: 30 }, hass);
  const up = () => $(el, '[data-which="high"][data-dir="1"]');
  up().click();
  up().click();
  up().click();
  assert.equal(hass.calls.length, 0, 'nothing sent while tapping');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(hass.calls.length, 1);
  assert.equal(hass.calls[0].data.target_temp_high, 71.5);
});

test("an edit made just before the last edit's timeout is still sent", (t) => {
  // The card drops an unconfirmed local value 8 s after sending it. A new
  // edit queued just before then must not be cleared with it.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hass = fakeHass(SINGLE);
  const el = mount({ entity: 'climate.furnace', debounce: 1000 }, hass);
  const up = () => $(el, '[data-which="single"][data-dir="1"]').click();
  up();
  t.mock.timers.tick(1000); // first edit sent; its 8 s timeout starts
  assert.equal(hass.calls.length, 1);
  t.mock.timers.tick(7500);
  up(); // waits out its debounce past the first edit's timeout
  t.mock.timers.tick(1000);
  assert.deepEqual(
    hass.calls.map((c) => c.data.temperature),
    [69, 70],
  );
});

test('an edit is still dropped when the thermostat never confirms it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hass = fakeHass(SINGLE);
  const el = mount({ entity: 'climate.furnace', debounce: 1000 }, hass);
  $(el, '[data-which="single"][data-dir="1"]').click();
  t.mock.timers.tick(1000);
  assert.equal($(el, '.sval').firstChild.textContent, '69');
  t.mock.timers.tick(8000);
  assert.equal($(el, '.sval').firstChild.textContent, '68', 'back to the entity value');
});

test('taps waiting out the debounce are sent when the card is removed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hass = fakeHass(DUAL);
  const el = mount({ entity: 'climate.test', debounce: 1000 }, hass);
  $(el, '[data-which="high"][data-dir="1"]').click();
  assert.equal(hass.calls.length, 0);
  el.remove();
  assert.deepEqual(hass.calls, [
    {
      domain: 'climate',
      service: 'set_temperature',
      data: { entity_id: 'climate.test', target_temp_low: 65, target_temp_high: 70.5 },
    },
  ]);
  t.mock.timers.tick(1000);
  assert.equal(hass.calls.length, 1, 'not sent a second time');
});

test('removing the card with nothing waiting sends nothing', () => {
  const hass = fakeHass(DUAL);
  const el = mount({ entity: 'climate.test' }, hass);
  el.remove();
  assert.equal(hass.calls.length, 0);
});

/** Tap the bar at x pixels from its left end, with the bar 200px wide. */
function tapBar(el, x) {
  const bar = $(el, '[data-act="bar"]');
  bar.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 26, right: 200, bottom: 26 });
  bar.dispatchEvent(new MouseEvent('click', { clientX: x, clientY: 13, bubbles: true }));
}

test('tapping the bar moves the nearest setpoint there', async () => {
  const hass = fakeHass(DUAL); // 60..80, heat 65, cool 70
  const el = mount({ entity: 'climate.test' }, hass);
  tapBar(el, 10); // 61: nearer heat
  await tick();
  tapBar(el, 190); // 79: nearer cool
  await tick();
  assert.deepEqual(
    hass.calls.map((c) => [c.data.target_temp_low, c.data.target_temp_high]),
    [
      [61, 70],
      [61, 79],
    ],
  );
});

test('tapping the bar sets a single setpoint or the humidity, clamped to the range', async () => {
  const furnace = fakeHass(SINGLE); // 45..95
  tapBar(mount({ entity: 'climate.furnace' }, furnace), 100);
  const dry = fakeHass(withState(DUAL, 'dry')); // humidity 30..99
  tapBar(mount({ entity: 'climate.test' }, dry), 250); // past the end
  await tick();
  assert.equal(furnace.calls[0].data.temperature, 70);
  assert.equal(dry.calls[0].data.humidity, 99);
});

test('bar_tap: false turns off tapping the bar', async () => {
  const hass = fakeHass(DUAL);
  tapBar(mount({ entity: 'climate.test', bar_tap: false }, hass), 10);
  await tick();
  assert.equal(hass.calls.length, 0);
});

test('single setpoint: one TARGET stepper sends temperature', async () => {
  const hass = fakeHass(SINGLE);
  const el = mount({ entity: 'climate.furnace' }, hass);
  assert.deepEqual(text(el, '.stepper .slabel'), ['TARGET']);
  $(el, '[data-which="single"][data-dir="-1"]').click();
  await tick();
  assert.deepEqual(hass.calls[0].data, { entity_id: 'climate.furnace', temperature: 67 });
});

test('mode, preset and fan buttons call their actions', async () => {
  const hass = fakeHass(DUAL);
  const el = mount({ entity: 'climate.test', styles: { preset_modes: 'buttons' } }, hass);
  $(el, '[data-group="hvac_modes"][data-value="cool"]').click();
  $(el, '[data-group="preset_modes"][data-value="eco"]').click();
  $(el, '[data-group="fan_modes"][data-value="high"]').click();
  await tick();
  assert.deepEqual(
    hass.calls.map((c) => [c.service, c.data]),
    [
      ['set_hvac_mode', { entity_id: 'climate.test', hvac_mode: 'cool' }],
      ['set_preset_mode', { entity_id: 'climate.test', preset_mode: 'eco' }],
      ['set_fan_mode', { entity_id: 'climate.test', fan_mode: 'high' }],
    ],
  );
});

test('swing and horizontal swing buttons call their actions', async () => {
  const hass = fakeHass(
    withState(DUAL, 'cool', {
      swing_modes: ['off', 'vertical'],
      swing_mode: 'off',
      swing_horizontal_modes: ['off', 'wide'],
      swing_horizontal_mode: 'wide',
    }),
  );
  const el = mount({ entity: 'climate.test' }, hass);
  assert.equal($(el, '[data-group="swing_horizontal_modes"].on').dataset.value, 'wide');
  assert.deepEqual(text(el, '.glabel'), ['PRESET', 'FAN', 'SWING', 'H-SWING']);
  $(el, '[data-group="swing_modes"][data-value="vertical"]').click();
  $(el, '[data-group="swing_horizontal_modes"][data-value="off"]').click();
  await tick();
  assert.deepEqual(
    hass.calls.map((c) => [c.service, c.data]),
    [
      ['set_swing_mode', { entity_id: 'climate.test', swing_mode: 'vertical' }],
      ['set_swing_horizontal_mode', { entity_id: 'climate.test', swing_horizontal_mode: 'off' }],
    ],
  );
});

test('the editor offers a mode list for each row the entity has', () => {
  const editor = document.createElement('ha-lcars-thermostat-card-editor');
  editor.hass = fakeHass(DUAL);
  editor.setConfig({ entity: 'climate.test' });
  const form = editor.querySelector('ha-form');
  const modes = form.schema.find((s) => s.title?.startsWith('Modes shown'));
  assert.deepEqual(
    modes.schema.map((s) => [s.name, form.computeLabel(s)]),
    [
      ['hvac_modes', 'HVAC modes'],
      ['preset_modes', 'Presets'],
      ['fan_modes', 'Fan modes'],
    ],
  );
});

test('hvac_modes and preset_modes options restrict and hide rows', () => {
  const el = mount({ entity: 'climate.test', hvac_modes: ['off', 'heat_cool'], preset_modes: false }, fakeHass(DUAL));
  assert.deepEqual(
    $$(el, '[data-group="hvac_modes"]').map((b) => b.dataset.value),
    ['off', 'heat_cool'],
  );
  assert.equal($$(el, '[data-group="preset_modes"]').length, 0);
});

test('dry mode: the bar shows humidity and the stepper sets it', async () => {
  const hass = fakeHass(withState(DUAL, 'dry'));
  const el = mount({ entity: 'climate.test' }, hass);
  assert.ok(
    text(el, '.tick span').every((t) => t.endsWith('%')),
    'humidity scale',
  );
  assert.deepEqual(text(el, '.stepper .slabel'), ['TARGET HUM']);
  $(el, '[data-which="humidity"][data-dir="1"]').click();
  await tick();
  assert.deepEqual(hass.calls[0], {
    domain: 'climate',
    service: 'set_humidity',
    data: { entity_id: 'climate.test', humidity: 46 },
  });
});

test('the humidity stepper shows the target in % and blinks until confirmed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const el = mount({ entity: 'climate.test', debounce: 1000 }, fakeHass(withState(DUAL, 'dry')));
  assert.equal($(el, '.sval').textContent, '45%');
  assert.ok(!$(el, '.sval.pending'));
  $(el, '[data-which="humidity"][data-dir="1"]').click();
  assert.equal($(el, '.sval').textContent, '46%');
  assert.ok($(el, '.sval.pending'));
  assert.equal($(el, '[data-which="humidity"][data-dir="1"]').getAttribute('aria-label'), 'TARGET HUM up');
});

test('auto mode: TEMP / HUMIDITY switch changes the bar', () => {
  const el = mount({ entity: 'climate.test' }, fakeHass(withState(DUAL, 'auto')));
  assert.ok($(el, '.viewtoggle'), 'switch shown in auto');
  assert.deepEqual(text(el, '.stepper .slabel'), ['HEAT', 'COOL']);
  $(el, '[data-act="view"][data-view="humidity"]').click();
  assert.deepEqual(text(el, '.stepper .slabel'), ['TARGET HUM']);
  $(el, '[data-act="view"][data-view="temperature"]').click();
  assert.deepEqual(text(el, '.stepper .slabel'), ['HEAT', 'COOL']);
});

test('no target humidity: no humidity view in dry mode', () => {
  const attrs = { ...DUAL.attributes };
  delete attrs.humidity;
  const el = mount({ entity: 'climate.test' }, fakeHass({ ...DUAL, state: 'dry', attributes: attrs }));
  assert.ok(!$(el, '[data-which="humidity"]'));
  assert.ok(!text(el, '.tick span').some((t) => t.endsWith('%')));
});

test('scale labels at the ends stay inside the bar', () => {
  const el = mount({ entity: 'climate.test' }, fakeHass(DUAL));
  const ticks = $$(el, '.tick');
  assert.ok(ticks[0].classList.contains('start'));
  assert.ok(ticks.at(-1).classList.contains('end'));
});

test('configured ranges limit the steppers and the humidity bar', async () => {
  const hass = fakeHass(withState(DUAL, 'dry'));
  const el = mount({ entity: 'climate.test', humidity_min: 40, humidity_max: 46 }, hass);
  const ticks = text(el, '.tick span');
  assert.equal(ticks[0], '40%');
  const up = () => $(el, '[data-which="humidity"][data-dir="1"]');
  for (let i = 0; i < 5; i++) up().click();
  await tick();
  assert.equal(hass.calls.at(-1).data.humidity, 46, 'stops at humidity_max');
});

test('a configured max above the entity limit is not offered', async () => {
  const hass = fakeHass(withState(DUAL, 'heat_cool', { target_temp_high: 79.5 }));
  const el = mount({ entity: 'climate.test', max: 90 }, hass);
  $(el, '[data-which="high"][data-dir="1"]').click();
  $(el, '[data-which="high"][data-dir="1"]').click();
  await tick();
  assert.equal(hass.calls.at(-1).data.target_temp_high, 80, 'entity max_temp is 80');
});

test('the default layout stacks faults, readings, bar, steppers, modes and sensors', () => {
  const hass = fakeHass(
    DUAL,
    { entity_id: 'binary_sensor.window', state: 'on', last_updated: '1', attributes: { friendly_name: 'Window' } },
    { entity_id: 'sensor.outdoor', state: '41', last_updated: '1', attributes: { unit_of_measurement: '°F' } },
  );
  const el = mount(
    { entity: 'climate.test', faults: [{ entity: 'binary_sensor.window' }], sensors: [{ entity: 'sensor.outdoor' }] },
    hass,
  );
  const order = [...$(el, '.body').children].map((n) => n.className.split(' ')[0]);
  assert.deepEqual(order, ['faults', 'readout', 'barwrap', 'steppers', 'group', 'group', 'group', 'readout']);
  assert.ok($(el, '.body > :last-child').classList.contains('sensors'));
});

test('readout shows any attribute, but not inherited ones such as constructor', () => {
  const el = mount(
    { entity: 'climate.test', readout: ['current_temperature', 'min_temp', 'constructor', 'no_such_attribute'] },
    fakeHass(DUAL),
  );
  assert.deepEqual(text(el, '.readout .rk'), ['INTERIOR', 'MIN TEMP']);
  assert.deepEqual(text(el, '.readout .rv'), ['66.0°F', '60']);
});

test('colours and background from the config cannot break out of their style', () => {
  const bad = 'red;position:fixed" data-x="1"><img src=x>';
  const el = mount(
    { entity: 'climate.test', background: bad, colors: { frame: bad, heat_cool: bad, heat: bad } },
    fakeHass(DUAL),
  );
  assert.ok(!$(el, 'img'), 'no element injected');
  assert.ok(!$(el, '[data-x]'), 'no attribute injected');
  for (const node of $$(el, '[style]')) {
    assert.ok(!node.getAttribute('style').includes(';position'), node.getAttribute('style'));
  }
});

test('unavailable entity shows a warning and no controls', () => {
  const el = mount({ entity: 'climate.test' }, fakeHass({ ...DUAL, state: 'unavailable', attributes: {} }));
  assert.ok($(el, '.warn'));
  assert.equal($$(el, '.arrow').length, 0);
});

test('missing entity does not throw', () => {
  const el = mount({ entity: 'climate.gone' }, fakeHass(DUAL));
  assert.ok(el.shadowRoot.innerHTML.length > 0);
});

test('compact layout hides the readings but keeps the bar', () => {
  const el = mount({ entity: 'climate.test', layout: 'compact' }, fakeHass(DUAL));
  assert.ok(!$(el, '.readout'));
  assert.ok($(el, '.bar'));
  assert.ok($$(el, '.tick').length <= 6, 'at most 6 scale labels');
  assert.equal($$(el, '.stepper').length, 2);
  const bare = mount({ entity: 'climate.test', layout: 'compact', show: { bar: false } }, fakeHass(DUAL));
  assert.ok(!$(bare, '.bar'), 'show: {bar: false} still hides it');
});

test('frame: false drops the LCARS frame', () => {
  const framed = mount({ entity: 'climate.test' }, fakeHass(DUAL));
  const bare = mount({ entity: 'climate.test', frame: false }, fakeHass(DUAL));
  assert.ok($(framed, '.elbow'));
  assert.ok(!$(bare, '.elbow'));
});

test('frame: right mirrors the frame; true and unset draw it on the left', () => {
  const unset = mount({ entity: 'climate.test' }, fakeHass(DUAL));
  const legacy = mount({ entity: 'climate.test', frame: true }, fakeHass(DUAL));
  const right = mount({ entity: 'climate.test', frame: 'right' }, fakeHass(DUAL));
  for (const el of [unset, legacy]) {
    assert.ok($(el, '.card.framed.left .elbow'));
    assert.ok(!$(el, '.card.right'));
  }
  assert.ok($(right, '.card.framed.right .elbow.top'));
  assert.ok($(right, '.card.right .side'));
});

test('a framed card reports more height for its frame in the masonry view', () => {
  const size = (cfg) => mount({ entity: 'climate.test', ...cfg }, fakeHass(DUAL)).getCardSize();
  assert.equal(size({}), 10);
  assert.equal(size({ frame: false }), 9);
  assert.equal(size({ layout: 'compact' }), 8);
  assert.equal(size({ layout: 'compact', frame: 'right' }), 8);
  assert.equal(size({ layout: 'compact', frame: false }), 7);
});

test('the card is listed for the card picker and has an editor', () => {
  assert.ok(window.customCards.some((c) => c.type === card));
  assert.ok(customElements.get('ha-lcars-thermostat-card-editor'));
});

/** The class names of the elements in each of the body's columns. */
const columns = (el) => $$(el, '.body > .col').map((col) => [...col.children].map((n) => n.className.split(' ')[0]));

test('horizontal: readings and controls in one column, modes in the other', () => {
  const el = mount({ entity: 'climate.test', orientation: 'horizontal' }, fakeHass(DUAL));
  assert.ok($(el, '.card.horizontal'));
  assert.deepEqual(columns(el), [
    ['readout', 'barwrap', 'steppers'],
    ['group', 'group', 'group'],
  ]);
});

test('horizontal compact: bar and steppers beside the modes', () => {
  const el = mount({ entity: 'climate.test', orientation: 'horizontal', layout: 'compact' }, fakeHass(DUAL));
  assert.deepEqual(columns(el), [
    ['barwrap', 'steppers'],
    ['group', 'group', 'group'],
  ]);
});

test('horizontal with no modes shown keeps a single column', () => {
  const el = mount(
    { entity: 'climate.test', orientation: 'horizontal', hvac_modes: false, preset_modes: false, fan_modes: false },
    fakeHass(DUAL),
  );
  assert.deepEqual(columns(el), [['readout', 'barwrap', 'steppers']]);
});

test('vertical: the bar stands upright beside the steppers', () => {
  const el = mount({ entity: 'climate.test', orientation: 'vertical' }, fakeHass(DUAL));
  assert.ok($(el, '.card.vertical'));
  const upright = $(el, '.body > .upright');
  assert.deepEqual(
    [...upright.children].map((n) => n.className),
    ['barwrap', 'controls'],
  );
  assert.ok($(el, '.upright > .controls > .steppers'));
  assert.equal($(el, '.bar').getAttribute('aria-orientation'), 'vertical');
  assert.ok($$(el, '.tick').length <= 8, 'at most 8 scale labels');
});

test('vertical: in auto the TEMP / HUMIDITY switch sits just above the steppers', () => {
  const hass = fakeHass({ ...DUAL, state: 'auto', attributes: { ...DUAL.attributes, humidity: 45 } });
  const el = mount({ entity: 'climate.test', orientation: 'vertical' }, hass);
  const side = $(el, '.upright > .controls');
  assert.deepEqual(
    [...side.children].map((n) => n.className),
    ['viewtoggle', 'steppers'],
  );
  assert.ok(!$(el, '.body > .viewtoggle'), 'not above the bar');
});

test('vertical compact: the bar stands upright beside the steppers', () => {
  const el = mount({ entity: 'climate.test', orientation: 'vertical', layout: 'compact' }, fakeHass(DUAL));
  assert.ok(!$(el, '.readout'));
  assert.ok($(el, '.body > .upright > .barwrap'));
  const bare = mount(
    { entity: 'climate.test', orientation: 'vertical', layout: 'compact', show: { bar: false } },
    fakeHass(DUAL),
  );
  assert.ok($(bare, '.body > .steppers'), 'without the bar the steppers stand alone');
});

test('vertical: tapping the bar reads the scale from bottom to top', async () => {
  const hass = fakeHass(SINGLE); // 45..95
  const el = mount({ entity: 'climate.furnace', orientation: 'vertical' }, hass);
  const bar = $(el, '[data-act="bar"]');
  bar.getBoundingClientRect = () => ({ left: 0, top: 0, width: 34, height: 200, right: 34, bottom: 200 });
  bar.dispatchEvent(new MouseEvent('click', { clientX: 17, clientY: 40, bubbles: true })); // 80% of the way up
  await tick();
  assert.equal(hass.calls[0].data.temperature, 85);
});

test('an unknown orientation draws the default layout', () => {
  const el = mount({ entity: 'climate.test', orientation: 'sideways' }, fakeHass(DUAL));
  assert.ok(!$(el, '.card.horizontal, .card.vertical'));
  assert.ok(!$(el, '.col, .upright'));
});

test('in a sections view the card takes its content height, with a minimum width per orientation', () => {
  const grid = (cfg) => mount({ entity: 'climate.test', ...cfg }, fakeHass(DUAL)).getGridOptions();
  assert.deepEqual(grid({}), { columns: 12, rows: 'auto', min_columns: 8 });
  assert.deepEqual(grid({ orientation: 'horizontal' }), { columns: 12, rows: 'auto', min_columns: 9 });
  assert.deepEqual(grid({ orientation: 'vertical', layout: 'compact', frame: false }), {
    columns: 12,
    rows: 'auto',
    min_columns: 8,
  });
  const size = (cfg) => mount({ entity: 'climate.test', ...cfg }, fakeHass(DUAL)).getCardSize();
  assert.equal(size({ orientation: 'vertical' }), 14);
  assert.equal(size({ orientation: 'horizontal', layout: 'compact' }), 5);
});

test('the editor offers the orientation and keeps default out of the config', () => {
  const editor = document.createElement('ha-lcars-thermostat-card-editor');
  editor.hass = fakeHass(DUAL);
  editor.setConfig({ entity: 'climate.test', orientation: 'vertical' });
  const form = editor.querySelector('ha-form');
  const layoutRow = form.schema.find((s) => s.type === 'grid' && s.schema.some((f) => f.name === 'orientation'));
  assert.ok(layoutRow, 'orientation is in the layout row');
  assert.equal(form.data.orientation, 'vertical');
  let sent;
  editor.addEventListener('config-changed', (e) => (sent = e.detail.config));
  form.dispatchEvent(new CustomEvent('value-changed', { detail: { value: { ...form.data, orientation: 'default' } } }));
  assert.ok(!('orientation' in sent), 'default is not written');
});

test('styles added to the shadow root by UIX or card-mod survive a redraw', () => {
  const hass = fakeHass(DUAL);
  const el = mount({ entity: 'climate.test' }, hass);
  const added = document.createElement('uix-node');
  el.shadowRoot.append(added);
  el.hass = fakeHass(withState(DUAL, 'cool'));
  assert.ok(added.parentNode === el.shadowRoot, 'still in the shadow root');
  assert.equal(el.shadowRoot.querySelectorAll('style').length, 1, "the card's own styles are added once");
  assert.ok($(el, '.card.framed'));
});
