/*
 * LCARS Thermostat Card for Home Assistant
 * https://github.com/dskindell/ha-lcars-thermostat-card
 *
 * A thermostat card for any climate entity, drawn in the LCARS style. Colours
 * come from the HA-LCARS theme variables (--lcars-*) with fallbacks, so the
 * card works with or without HA-LCARS installed.
 *
 * No build step and no dependencies: this file is what the Marketplace serves.
 */
// @ts-check

export const VERSION = '0.5.1-beta.1';
const CARD_TAG = 'ha-lcars-thermostat-card';
const EDITOR_TAG = 'ha-lcars-thermostat-card-editor';

/* ------------------------------------------------------------------------ */
/* Pure logic (exported for tests)                                          */
/* ------------------------------------------------------------------------ */

/** How long a sent change may go unconfirmed before the card shows the thermostat's own value again. */
const CONFIRM_TIMEOUT_MS = 8000;
/** A preset, fan or swing row with more options than this becomes a dropdown. */
const DROPDOWN_OVER = 6;
/** HVAC modes where the bar shows humidity, and where it offers a TEMP / HUMIDITY switch. */
const DEFAULT_HUMIDITY_MODES = ['dry'];
const DEFAULT_HUMIDITY_TOGGLE_MODES = ['auto'];

export const HVAC_MODE_ORDER = ['heat_cool', 'auto', 'heat', 'cool', 'dry', 'fan_only', 'off'];

/**
 * The rows of mode buttons, in the order the card draws them. `key` is both
 * the row's config option and the entity attribute listing its options.
 * `field` is the attribute holding the selected option (for HVAC modes, the
 * entity's state) and the field of the `service` that selects one. `label`
 * is the row's default label on the card, `editorLabel` its name in the
 * visual editor.
 */
export const MODE_ROWS = [
  { key: 'hvac_modes', field: 'hvac_mode', service: 'set_hvac_mode', label: 'MODE', editorLabel: 'HVAC modes' },
  { key: 'preset_modes', field: 'preset_mode', service: 'set_preset_mode', label: 'PRESET', editorLabel: 'Presets' },
  { key: 'fan_modes', field: 'fan_mode', service: 'set_fan_mode', label: 'FAN', editorLabel: 'Fan modes' },
  { key: 'swing_modes', field: 'swing_mode', service: 'set_swing_mode', label: 'SWING', editorLabel: 'Swing modes' },
  {
    key: 'swing_horizontal_modes',
    field: 'swing_horizontal_mode',
    service: 'set_swing_horizontal_mode',
    label: 'H-SWING',
    editorLabel: 'Horizontal swing modes',
  },
];

const modeRow = (key) => MODE_ROWS.find((r) => r.key === key);

/** The selected option of a mode row: the HVAC mode is the entity's state. */
export function currentMode(row, stateObj) {
  return row.key === 'hvac_modes' ? stateObj?.state : stateObj?.attributes?.[row.field];
}

const DEFAULT_LABELS = {
  heat: 'HEAT',
  cool: 'COOL',
  target: 'TARGET',
  humidity: 'HUMIDITY',
  target_humidity: 'TARGET HUM',
  interior: 'INTERIOR',
  status: 'STATUS',
  mode: 'MODE',
  preset: 'PRESET',
  fan: 'FAN',
  swing: 'SWING',
  swing_horizontal: 'H-SWING',
  now: 'NOW',
  ...Object.fromEntries(MODE_ROWS.map((r) => [r.key, r.label])),
  unavailable: 'UNAVAILABLE',
  temperature_view: 'TEMP',
  humidity_view: 'HUMIDITY',
};

const MODE_NAMES = {
  heat_cool: 'HEAT·COOL',
  fan_only: 'FAN',
  off: 'OFF',
  auto: 'AUTO',
  heat: 'HEAT',
  cool: 'COOL',
  dry: 'DRY',
};

/** Decimal places implied by a step (0.5 -> 1, 1 -> 0, 0.25 -> 2). */
export function decimalsForStep(step) {
  const s = String(step);
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

/** Round a value to the nearest multiple of step, counted from min. */
export function snap(value, step, min = 0) {
  const n = Math.round((value - min) / step);
  const d = decimalsForStep(step) + decimalsForStep(min);
  return Number((min + n * step).toFixed(Math.min(d, 6)));
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * The setpoint layout an entity is in right now:
 * 'dual' (target_temp_low/high), 'single' (temperature) or 'none'.
 */
export function setpointMode(attrs) {
  if (attrs == null) return 'none';
  if (isNum(attrs.target_temp_low) && isNum(attrs.target_temp_high)) return 'dual';
  if (isNum(attrs.temperature)) return 'single';
  return 'none';
}

function isNum(v) {
  return v !== null && v !== undefined && v !== '' && !Number.isNaN(Number(v));
}

/**
 * Temperature limits for an entity: card config wins over entity attributes.
 * Without a target_temp_step the card uses 0.5 for Celsius and 1 otherwise.
 */
export function temperatureLimits(attrs, config = {}, unit = '°C') {
  const step = Number(config.step ?? attrs?.target_temp_step ?? (unit === '°C' ? 0.5 : 1));
  const range = narrowRange(
    attrs?.min_temp ?? (unit === '°C' ? 7 : 45),
    attrs?.max_temp ?? (unit === '°C' ? 35 : 95),
    config.min,
    config.max,
  );
  return { step, ...range };
}

/**
 * The range the card offers: the entity's own range, narrowed by the
 * configured min and max but never widened past it, since the entity would
 * reject a value outside its range. A configured range that leaves nothing
 * (min at or above max) is ignored.
 */
export function narrowRange(entityMin, entityMax, configMin, configMax) {
  const lo = Number(entityMin);
  const hi = Number(entityMax);
  const isSet = (v) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v));
  const min = isSet(configMin) ? Math.min(Math.max(Number(configMin), lo), hi) : lo;
  const max = isSet(configMax) ? Math.max(Math.min(Number(configMax), hi), lo) : hi;
  return min < max ? { min, max } : { min: lo, max: hi };
}

/**
 * Apply a change to a pair of setpoints and keep them valid:
 * inside [min, max], on the step grid, and low <= high - gap.
 * `which` is 'low' or 'high'; the other setpoint is pushed when needed.
 */
export function adjustRange(low, high, which, value, { step, min, max, gap = 0 }) {
  let lo = Number(low);
  let hi = Number(high);
  if (which === 'low') {
    lo = clamp(snap(value, step, min), min, max - gap);
    if (hi < lo + gap) hi = clamp(snap(lo + gap, step, min), min, max);
  } else {
    hi = clamp(snap(value, step, min), min + gap, max);
    if (lo > hi - gap) lo = clamp(snap(hi - gap, step, min), min, max);
  }
  return { low: lo, high: hi };
}

export function adjustSingle(value, { step, min, max }) {
  return clamp(snap(value, step, min), min, max);
}

/** Nice tick spacing for a scale so there are at most `maxTicks` labels. */
export function tickInterval(min, max, maxTicks = 12) {
  const span = Math.abs(max - min);
  if (!span) return 1;
  for (const t of [0.5, 1, 2, 5, 10, 20, 25, 50, 100]) {
    if (span / t <= maxTicks) return t;
  }
  return Math.ceil(span / maxTicks);
}

export function ticks(min, max, maxTicks = 12) {
  const t = tickInterval(min, max, maxTicks);
  const first = Math.ceil(min / t) * t;
  const out = [];
  for (let v = first; v <= max + 1e-9; v += t) out.push(Number(v.toFixed(6)));
  return out;
}

/** Position of a value on a scale, 0..100 (%). */
export function percent(value, min, max) {
  if (max === min) return 0;
  return clamp(((value - min) / (max - min)) * 100, 0, 100);
}

/**
 * Which scale the bar shows: 'temperature' or 'humidity'.
 * Humidity needs a target humidity on the entity. In a humidity mode (dry by
 * default) the bar always shows humidity; in a toggle mode (auto by default)
 * it shows whichever view the user picked, temperature first.
 */
export function barView(hvacMode, attrs, config = {}, chosen = null) {
  if (!isNum(attrs?.humidity)) return 'temperature';
  const { forced, toggled } = humidityModes(config);
  if (forced.includes(hvacMode)) return 'humidity';
  if (toggled.includes(hvacMode)) return chosen === 'humidity' ? 'humidity' : 'temperature';
  return 'temperature';
}

function humidityModes(config) {
  return {
    forced: config.humidity_modes ?? DEFAULT_HUMIDITY_MODES,
    toggled: config.humidity_toggle_modes ?? DEFAULT_HUMIDITY_TOGGLE_MODES,
  };
}

/** True when the bar offers a TEMP / HUMIDITY switch in this mode. */
export function hasViewToggle(hvacMode, attrs, config = {}) {
  if (!isNum(attrs?.humidity)) return false;
  const { forced, toggled } = humidityModes(config);
  return toggled.includes(hvacMode) && !forced.includes(hvacMode);
}

export function humidityLimits(attrs, config = {}) {
  return {
    step: Number(config.humidity_step ?? attrs?.target_humidity_step ?? 1),
    ...narrowRange(attrs?.min_humidity ?? 30, attrs?.max_humidity ?? 99, config.humidity_min, config.humidity_max),
  };
}

/**
 * Narrowest a mode button may get so its name still fits: the buttons share
 * one row while they fit and wrap onto more rows when the card is narrow.
 */
export function pillMinWidth(names) {
  const longest = Math.max(0, ...names.map((n) => String(n).length));
  return Math.max(64, Math.ceil(longest * 6.5 + 20));
}

/**
 * Which side the LCARS frame's side bar and elbows sit on: 'left', 'right',
 * or null for no frame. `true` and an unset value mean 'left' and `false`
 * means none, as before `left` and `right` existed.
 */
export function frameSide(frame) {
  if (frame === false || frame === 'none') return null;
  return frame === 'right' ? 'right' : 'left';
}

/**
 * The card's orientation: 'horizontal' (readings and controls beside the
 * modes), 'vertical' (narrow, with an upright bar) or 'default' (one column).
 * Anything else, or nothing, means 'default'.
 */
export function orientationOf(config) {
  const o = config?.orientation;
  return o === 'horizontal' || o === 'vertical' ? o : 'default';
}

/*
 * Positions on the bar are given as CSS variables, in % of the scale: --p
 * for a point (tick, edge, label, NOW marker) and --a to --b for the band.
 * The stylesheet turns them into left/width, or bottom/height on an upright
 * bar, so the same markup draws either.
 */

/** One tick on the bar's scale; labels at the ends are kept inside the card. */
function tickHtmlFor(pos, text) {
  const edge = pos < 3 ? ' start' : pos > 97 ? ' end' : '';
  return `<div class="tick${edge}" style="--p:${pos}"><span>${esc(text)}</span></div>`;
}

/** The bar's fill up to a single target, with its edge and label. */
function singleFillHtml(pos, color, label) {
  return {
    fill: `<div class="band" style="--a:0;--b:${pos};background:${color};opacity:.55"></div><div class="edge" style="--p:${pos};background:${color}"></div>`,
    caps: `<div class="cap" style="--p:${pos};color:${color}">${esc(label)}</div>`,
  };
}

function nowHtml(pos, label) {
  return `<div class="now" style="--p:${pos}"><i></i><span>${esc(label)}</span></div>`;
}

/** Options to show for a mode group: entity list, filtered and ordered by config. */
export function filterOptions(available, configured) {
  const list = Array.isArray(available) ? available : [];
  if (configured === false) return [];
  if (!Array.isArray(configured) || configured.length === 0) {
    return list;
  }
  return configured.filter((m) => list.includes(m));
}

export function sortHvacModes(modes) {
  return [...modes].sort((a, b) => {
    const ia = HVAC_MODE_ORDER.indexOf(a);
    const ib = HVAC_MODE_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
}

export function prettyName(value, names = {}) {
  if (value == null) return '';
  if (names && Object.prototype.hasOwnProperty.call(names, value)) return String(names[value]);
  if (MODE_NAMES[value]) return MODE_NAMES[value];
  return String(value).replace(/_/g, ' ').toUpperCase();
}

export function formatNumber(value, decimals) {
  if (!isNum(value)) return null;
  return Number(value).toFixed(decimals);
}

/* ------------------------------------------------------------------------ */
/* Colours                                                                  */
/* ------------------------------------------------------------------------ */

const COLORS = {
  heat: 'var(--lcars-orange, #ff7700)',
  cool: 'var(--lcars-blue, #5599ff)',
  heat_cool: 'var(--lcars-ui-secondary, var(--lcars-african-violet, #cc88ff))',
  auto: 'var(--lcars-green, #33cc99)',
  dry: 'var(--lcars-gold, #ffaa00)',
  fan_only: 'var(--lcars-ice, #99ccff)',
  humidity: 'var(--lcars-ice, #99ccff)',
  off: 'var(--lcars-gray, #666688)',
  heating: 'var(--lcars-orange, #ff7700)',
  cooling: 'var(--lcars-blue, #5599ff)',
  preheating: 'var(--lcars-orange, #ff7700)',
  drying: 'var(--lcars-gold, #ffaa00)',
  fan: 'var(--lcars-ice, #99ccff)',
  defrosting: 'var(--lcars-ice, #99ccff)',
  idle: 'var(--lcars-ui-primary, #ffbbaa)',
  selected: 'var(--lcars-ui-tertiary, var(--lcars-red, #dd4444))',
  frame: 'var(--lcars-ui-primary, var(--lcars-orange, #ff9966))',
  label: 'var(--lcars-ui-secondary, #cc88ff)',
  value: 'var(--lcars-ui-primary, #ffbbaa)',
  inactive: 'var(--lcars-gray, #666688)',
  track: 'var(--lcars-ui-quaternary, var(--lcars-gray, #666688))',
  fault: 'var(--lcars-alert-red, var(--lcars-red, #cc0000))',
  now: 'var(--lcars-text-light, #ffffff)',
};

/**
 * Colour for a mode, preset, action or part of the card. Only a key the
 * config or the table actually holds counts: a mode named after an inherited
 * property such as `constructor` must not pick that up as its colour.
 */
export function colorFor(key, config = {}) {
  const own = (o) => o != null && Object.prototype.hasOwnProperty.call(o, key) && o[key];
  return cssValue(own(config.colors)) || own(COLORS) || COLORS.heat_cool;
}

/** Text on the theme's colour for a selected item (HA-LCARS sets it per theme). */
const SELECTED_TEXT = 'var(--lcars-ui-tertiary-text, var(--lcars-text-dark, #000))';

/**
 * Style of a selected button. HA-LCARS colours a selected item, such as the
 * current sidebar entry, with --lcars-ui-tertiary, so every selected button
 * uses that colour and its text colour, whatever the mode. A colour the config
 * gives the button's value (`colors: {heat: …}`) or `colors: {selected: …}`
 * comes first. `key` is the button's value, or null for one without a value.
 */
export function selectedStyle(key, config = {}) {
  const own = (k) =>
    k != null && config.colors != null && Object.prototype.hasOwnProperty.call(config.colors, k)
      ? cssValue(config.colors[k])
      : '';
  const col = own(key) || own('selected');
  return col ? `--c:${col}` : `--c:${COLORS.selected};--t:${SELECTED_TEXT}`;
}

/**
 * A colour or other value from the config, made safe to put in a style
 * attribute: characters that could end the value, the declaration or the
 * attribute are removed. No CSS colour, var() or function needs them.
 */
export function cssValue(v) {
  return v == null || v === false ? '' : String(v).replace(/[;{}"'<>\\\n\r]/g, '');
}

/* ------------------------------------------------------------------------ */
/* Helpers                                                                  */
/* ------------------------------------------------------------------------ */

function esc(s) {
  return String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

function fire(node, type, detail) {
  node.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
}

/**
 * The elements' base class. Outside a browser (the logic tests) there is no
 * HTMLElement, so a plain class stands in; the type is always HTMLElement.
 * @type {typeof HTMLElement}
 */
const Base = globalThis.HTMLElement ?? /** @type {any} */ (class {});

/* ------------------------------------------------------------------------ */
/* Readings                                                                 */
/* ------------------------------------------------------------------------ */

/** The modes (HVAC, preset, fan) are left out: their selected buttons already show them. */
const DEFAULT_READOUT = ['current_temperature', 'current_humidity', 'hvac_action'];

/** A mode-like attribute by its display name, or null when it is not set. */
const named = (card, v) => (v ? prettyName(v, card._config.names) : null);
const percentText = (v) => (isNum(v) ? `${formatNumber(v, 0)}%` : null);

/**
 * The built-in readings, by `readout` key: the label key, the value (null
 * leaves the reading out) and an optional colour. Any other key shows the
 * entity attribute of that name (attributeReading).
 */
const READINGS = {
  current_temperature: {
    label: 'interior',
    value: (card, s) => {
      const t = s.attributes.current_temperature;
      return isNum(t) ? `${formatNumber(t, Math.max(1, card._decimals()))}${card._unit}` : null;
    },
  },
  current_humidity: { label: 'humidity', value: (card, s) => percentText(s.attributes.current_humidity) },
  hvac_action: {
    label: 'status',
    value: (card, s) => named(card, s.attributes.hvac_action),
    color: (card, s) => colorFor(s.attributes.hvac_action ?? 'idle', card._config),
  },
  hvac_mode: {
    label: 'mode',
    value: (card, s) => prettyName(s.state, card._config.names),
    color: (card, s) => colorFor(s.state, card._config),
  },
  preset_mode: { label: 'preset', value: (card, s) => named(card, s.attributes.preset_mode) },
  fan_mode: { label: 'fan', value: (card, s) => named(card, s.attributes.fan_mode) },
  swing_mode: { label: 'swing', value: (card, s) => named(card, s.attributes.swing_mode) },
  target_humidity: { label: 'target_humidity', value: (card, s) => percentText(s.attributes.humidity) },
};

function attributeReading(card, stateObj, key) {
  // Only the entity's own attributes: not inherited ones such as constructor.
  const v = Object.prototype.hasOwnProperty.call(stateObj.attributes, key) ? stateObj.attributes[key] : null;
  return v == null ? null : prettyName(v, card._config.names);
}

/* ------------------------------------------------------------------------ */
/* Card                                                                     */
/* ------------------------------------------------------------------------ */

export class LcarsThermostatCard extends Base {
  /*
   * The life of a setpoint change:
   * 1. A tap (_nudge, _barTap) goes to _queue, which merges it into _pending
   *    ({ low, high } | { temp }, plus { humidity }) and redraws, so the new
   *    value shows at once and blinks. _queue (re)starts _timer, the debounce.
   * 2. When _timer fires (or the card is removed), _flush sends _pending as
   *    one set_temperature and/or set_humidity, and starts _pendingTimeout.
   * 3. Each state update runs _reconcilePending: once the entity reports
   *    every pending value and no debounce is running, _pending is cleared.
   * 4. If that never happens (rejected, rounded) _pendingTimeout clears
   *    _pending after CONFIRM_TIMEOUT_MS; a failed call clears it at once.
   *    A new tap cancels _pendingTimeout, so it cannot clear the new change.
   */
  constructor() {
    super();
    this._pending = null;
    this._timer = null;
    this._pendingTimeout = null;
    this._lastKey = '';
  }

  static getConfigElement() {
    return document.createElement(EDITOR_TAG);
  }

  static getStubConfig(hass) {
    const entity = Object.keys(hass?.states ?? {}).find((e) => e.startsWith('climate.'));
    return { entity: entity ?? 'climate.example' };
  }

  setConfig(config) {
    if (!config || !config.entity) throw new Error('entity is required');
    if (!String(config.entity).startsWith('climate.')) throw new Error('entity must be a climate entity');
    this._config = {
      layout: 'full',
      frame: true,
      debounce: 1000,
      gap: 0,
      fallback: 'N/A',
      ...config,
    };
    this._lastKey = '';
    if (!this.shadowRoot) this.attachShadow({ mode: 'open' });
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const key = this._stateKey();
    if (key !== this._lastKey) {
      this._lastKey = key;
      this._reconcilePending();
      this._render();
    }
  }

  get hass() {
    return this._hass;
  }

  /**
   * Height for the masonry view, in its 50px units, [framed, frameless]. The
   * card's height depends on its width (mode buttons and steppers wrap), so
   * these are measured at 400px (800px for horizontal) with seven HVAC modes.
   */
  getCardSize() {
    const compact = this._config?.layout === 'compact';
    const framed = frameSide(this._config?.frame) !== null;
    const size = {
      default: compact ? [8, 7] : [10, 9],
      horizontal: compact ? [5, 4] : [8, 5],
      vertical: compact ? [11, 9] : [14, 12],
    }[orientationOf(this._config)];
    return framed ? size[0] : size[1];
  }

  /**
   * In a sections view the card takes the height of its content (rows:
   * 'auto'): a fixed row count is always wrong at some width and lets the
   * card spill over the one below. The minimum widths keep the steppers and
   * mode buttons from being cut off in a section of about 370px
   * (8 columns is about 245px; the vertical layout fits down to 240px).
   */
  getGridOptions() {
    return {
      columns: 12,
      rows: 'auto',
      min_columns: { default: 8, horizontal: 9, vertical: 8 }[orientationOf(this._config)],
    };
  }

  connectedCallback() {
    this._render();
  }

  disconnectedCallback() {
    // Taps still waiting out the debounce are sent now rather than lost when
    // the card leaves the page (a view change, the dashboard editor).
    if (this._timer) {
      clearTimeout(this._timer);
      this._flush();
    }
  }

  /* --- state ------------------------------------------------------------ */

  _entities() {
    const c = this._config ?? {};
    const list = [c.entity];
    for (const s of c.sensors ?? []) if (s?.entity) list.push(s.entity);
    for (const f of c.faults ?? []) if (f?.entity) list.push(f.entity);
    if (c.toggle?.entity) list.push(c.toggle.entity);
    return list;
  }

  _stateKey() {
    if (!this._hass) return '';
    return this._entities()
      .map((e) => {
        const s = this._hass.states[e];
        return s ? `${e}:${s.last_updated}:${s.state}` : `${e}:missing`;
      })
      .join('|');
  }

  get _stateObj() {
    return this._hass?.states?.[this._config?.entity];
  }

  get _unit() {
    return this._config?.unit ?? this._hass?.config?.unit_system?.temperature ?? '°C';
  }

  _limits() {
    return temperatureLimits(this._stateObj?.attributes, this._config, this._unit);
  }

  _decimals() {
    if (isNum(this._config.decimals)) return Number(this._config.decimals);
    return decimalsForStep(this._limits().step);
  }

  /** Setpoint values shown: pending local edits win over entity state. */
  _setpoints() {
    const a = this._stateObj?.attributes ?? {};
    const mode = setpointMode(a);
    const p = this._pending ?? {};
    if (mode === 'dual') {
      return { mode, low: Number(p.low ?? a.target_temp_low), high: Number(p.high ?? a.target_temp_high) };
    }
    if (mode === 'single') return { mode, temp: Number(p.temp ?? a.temperature) };
    return { mode };
  }

  _reconcilePending() {
    if (!this._pending) return;
    const a = this._stateObj?.attributes ?? {};
    const p = this._pending;
    const done =
      (p.low == null || Number(a.target_temp_low) === p.low) &&
      (p.high == null || Number(a.target_temp_high) === p.high) &&
      (p.temp == null || Number(a.temperature) === p.temp) &&
      (p.humidity == null || Number(a.humidity) === p.humidity);
    if (done && !this._timer) this._pending = null;
  }

  /* --- actions ---------------------------------------------------------- */

  _call(domain, service, data) {
    return this._hass.callService(domain, service, { entity_id: this._config.entity, ...data });
  }

  _queue(change) {
    this._pending = { ...(this._pending ?? {}), ...change };
    this._render();
    // A new edit replaces the last one's timeout: left running, it would
    // clear this edit before it is sent.
    clearTimeout(this._pendingTimeout);
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this._flush(), Number(this._config.debounce) || 0);
  }

  _flush() {
    this._timer = null;
    const p = this._pending;
    if (!p) return;
    const calls = [];
    if (p.low != null || p.high != null) {
      calls.push(this._call('climate', 'set_temperature', { target_temp_low: p.low, target_temp_high: p.high }));
    } else if (p.temp != null) {
      calls.push(this._call('climate', 'set_temperature', { temperature: p.temp }));
    }
    if (p.humidity != null) calls.push(this._call('climate', 'set_humidity', { humidity: p.humidity }));
    Promise.all(calls).catch((err) => {
      this._pending = null;
      this._render();
      fire(this, 'hass-notification', { message: `LCARS thermostat: ${err?.message ?? err}` });
    });
    // If the entity never reports the new value (rejected, rounded), drop the
    // local value after a while so the card shows the truth again.
    clearTimeout(this._pendingTimeout);
    this._pendingTimeout = setTimeout(() => {
      this._pending = null;
      this._render();
    }, CONFIRM_TIMEOUT_MS);
  }

  _view() {
    const s = this._stateObj;
    return barView(s?.state, s?.attributes, this._config, this._chosenView);
  }

  _nudge(which, direction) {
    const lim = { ...this._limits(), gap: Number(this._config.gap) || 0 };
    const sp = this._setpoints();
    if (which === 'humidity') {
      const a = this._stateObj.attributes;
      const hl = humidityLimits(a, this._config);
      const cur = Number(this._pending?.humidity ?? a.humidity);
      this._queue({ humidity: adjustSingle(cur + direction * hl.step, hl) });
      return;
    }
    if (sp.mode === 'dual') {
      const cur = which === 'low' ? sp.low : sp.high;
      const r = adjustRange(sp.low, sp.high, which, cur + direction * lim.step, lim);
      this._queue({ low: r.low, high: r.high });
    } else if (sp.mode === 'single') {
      this._queue({ temp: adjustSingle(sp.temp + direction * lim.step, lim) });
    }
  }

  /** Tap on the bar: move the nearest setpoint to that point. */
  _barTap(ev) {
    if (this._config.bar_tap === false) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    // How far along the scale the tap was: left to right, or bottom to top on an upright bar.
    const along =
      orientationOf(this._config) === 'vertical'
        ? (rect.bottom - ev.clientY) / rect.height
        : (ev.clientX - rect.left) / rect.width;
    const frac = clamp(along, 0, 1);
    if (this._view() === 'humidity') {
      const hl = humidityLimits(this._stateObj.attributes, this._config);
      this._queue({ humidity: adjustSingle(hl.min + frac * (hl.max - hl.min), hl) });
      return;
    }
    const lim = { ...this._limits(), gap: Number(this._config.gap) || 0 };
    const value = lim.min + frac * (lim.max - lim.min);
    const sp = this._setpoints();
    if (sp.mode === 'dual') {
      const which = Math.abs(value - sp.low) <= Math.abs(value - sp.high) ? 'low' : 'high';
      const r = adjustRange(sp.low, sp.high, which, value, lim);
      this._queue({ low: r.low, high: r.high });
    } else if (sp.mode === 'single') {
      this._queue({ temp: adjustSingle(value, lim) });
    }
  }

  _setMode(group, value) {
    const row = modeRow(group);
    if (!row) return;
    this._call('climate', row.service, { [row.field]: value }).catch((err) =>
      fire(this, 'hass-notification', { message: `LCARS thermostat: ${err?.message ?? err}` }),
    );
  }

  _action(actionConfig, entityId) {
    const a = actionConfig ?? { action: 'more-info' };
    switch (a.action) {
      case 'none':
        return;
      case 'navigate':
        if (a.navigation_path) {
          history.pushState(null, '', a.navigation_path);
          fire(window, 'location-changed', { replace: false });
        }
        return;
      case 'url':
        if (a.url_path) window.open(a.url_path, '_blank', 'noopener');
        return;
      case 'toggle':
        this._hass.callService('homeassistant', 'toggle', { entity_id: a.entity ?? entityId });
        return;
      case 'perform-action':
      case 'call-service': {
        const name = a.perform_action ?? a.service;
        if (!name) return;
        const [domain, service] = name.split('.');
        this._hass.callService(domain, service, a.data ?? a.service_data ?? {}, a.target);
        return;
      }
      default:
        fire(this, 'hass-more-info', { entityId: a.entity ?? entityId });
    }
  }

  /* --- render ----------------------------------------------------------- */

  _label(key) {
    return (this._config.labels && this._config.labels[key]) || DEFAULT_LABELS[key] || key.toUpperCase();
  }

  _show(part, dflt = true) {
    const s = this._config.show;
    if (s && Object.prototype.hasOwnProperty.call(s, part)) return s[part] !== false;
    if (this._config.layout === 'compact' && ['readout', 'sensors'].includes(part)) return false;
    return dflt;
  }

  _fmtTemp(v) {
    const n = formatNumber(v, this._decimals());
    return n == null ? this._config.fallback : n;
  }

  _render() {
    if (!this.shadowRoot || !this._config) return;
    const stateObj = this._stateObj;
    if (!this._hass) {
      this._paint('', '', '');
      return;
    }
    if (!stateObj) {
      this._paint(
        'card',
        '',
        `<div class="body"><div class="warn">ENTITY NOT FOUND: ${esc(this._config.entity)}</div></div>`,
      );
      return;
    }
    const c = this._config;
    const a = stateObj.attributes;
    const unavailable = stateObj.state === 'unavailable' || stateObj.state === 'unknown';
    const name = c.name ?? a.friendly_name ?? c.entity;
    const action = a.hvac_action;
    const actionColor = colorFor(action ?? 'idle', c);
    const active = ['heating', 'cooling', 'preheating', 'drying', 'defrosting'].includes(action);

    const content = unavailable
      ? `<div class="warn">${esc(this._label('unavailable'))}</div>`
      : this._arrange(this._regions(stateObj));
    const vars = `--frame:${colorFor('frame', c)};--lbl:${colorFor('label', c)};--val:${colorFor('value', c)};--inactive:${colorFor('inactive', c)};--track:${colorFor('track', c)};${c.background ? `--bg:${cssValue(c.background)};` : ''}`;
    const side = frameSide(c.frame);
    const orientation = orientationOf(c);
    const cls = `card ${c.layout === 'compact' ? 'compact' : ''} ${side ? `framed ${side}` : ''} ${orientation === 'default' ? '' : orientation}`;
    const body = `<div class="body">${content}</div>`;
    const inner = !side
      ? body
      : `${this._renderHeader(this._show('name') ? name : '', actionColor, active)}
           <div class="mid"><div class="side"></div>${body}</div>
           <div class="foot"><div class="elbow bottom"></div><div class="fbar"></div></div>`;
    this._paint(cls, vars, inner);
    this._bind();
  }

  /**
   * Puts the card in the shadow root: the styles and the card element are
   * added once, and later only the card element's class, style and content
   * change. Anything else in the shadow root stays, such as the styles UIX and
   * card-mod add there for their `class` and `style` options.
   */
  _paint(cls, style, inner) {
    const root = /** @type {ShadowRoot} */ (this.shadowRoot);
    if (this._card?.parentNode !== root) {
      const tpl = document.createElement('template');
      tpl.innerHTML = `${STYLE}<div></div>`;
      const [styles, card] = [...tpl.content.children];
      root.prepend(styles, card);
      this._card = /** @type {HTMLElement} */ (card);
    }
    this._card.className = cls;
    if (style) this._card.setAttribute('style', style);
    else this._card.removeAttribute('style');
    this._card.innerHTML = inner;
  }

  /**
   * The card's content as named regions, each an HTML string, empty when
   * hidden or when there is nothing to show:
   * - faults: the fault lamps
   * - readout: the readings
   * - viewToggle: the TEMP / HUMIDITY switch, shown with the bar
   * - bar: the temperature or humidity bar
   * - setpoints: the steppers
   * - modes: the rows of mode buttons
   * - sensors: the extra sensor rows
   */
  _regions(stateObj) {
    const a = stateObj.attributes;
    const humidityView = this._view() === 'humidity' && this._show('humidity');
    const bar = this._show('bar');
    let setpoints = '';
    if (humidityView) setpoints = this._renderHumidity(a);
    else if (this._show('setpoints')) setpoints = this._renderSteppers();
    return {
      faults: this._show('faults') ? this._renderFaults() : '',
      readout: this._show('readout') ? this._renderReadout(stateObj) : '',
      viewToggle: bar ? this._renderViewToggle() : '',
      bar: bar ? (humidityView ? this._renderHumidityBar(a) : this._renderBar(a)) : '',
      setpoints,
      modes: MODE_ROWS.map((row) => (this._show(row.key) ? this._renderGroup(row, stateObj) : '')).join(''),
      sensors: this._show('sensors') ? this._renderSensors() : '',
    };
  }

  /**
   * Place the regions in the card body, by orientation:
   * - default: one column
   * - horizontal: two columns, readings and controls beside the modes and sensors
   * - vertical: one column, with the bar upright beside the steppers
   */
  _arrange(r) {
    switch (orientationOf(this._config)) {
      case 'horizontal':
        return [
          [r.faults, r.readout, r.viewToggle, r.bar, r.setpoints],
          [r.modes, r.sensors],
        ]
          .map((col) => col.join(''))
          .filter(Boolean)
          .map((col) => `<div class="col">${col}</div>`)
          .join('');
      case 'vertical': {
        // The TEMP / HUMIDITY switch sits just above the steppers it changes, beside the bar.
        const controls = r.bar
          ? `<div class="upright">${r.bar}<div class="controls">${r.viewToggle}${r.setpoints}</div></div>`
          : r.setpoints;
        return [r.faults, r.readout, controls, r.modes, r.sensors].join('');
      }
      default:
        return [r.faults, r.readout, r.viewToggle, r.bar, r.setpoints, r.modes, r.sensors].join('');
    }
  }

  /** Most labels the bar's scale may have. */
  _tickBudget() {
    if (this._config.layout === 'compact') return 6;
    return orientationOf(this._config) === 'vertical' ? 8 : 12;
  }

  _renderHeader(name, actionColor, active) {
    const toggle = this._config.toggle?.entity ? this._renderToggle() : '';
    return `<div class="head" data-act="title">
      <div class="elbow top"></div><div class="hbar"></div>
      <div class="hrow">
        <div class="lamp ${active ? 'pulse' : ''}" style="background:${actionColor}" title="${esc(prettyName(this._stateObj?.attributes?.hvac_action ?? ''))}"></div>
        ${toggle}
        <div class="title">${esc(String(name).toUpperCase())}</div>
      </div>
    </div>`;
  }

  _renderToggle() {
    const t = this._config.toggle;
    const s = this._hass.states[t.entity];
    const on = s?.state === 'on';
    const label = t.name ?? s?.attributes?.friendly_name ?? t.entity;
    return `<button class="pill toggle ${on ? 'on' : ''}" data-act="toggle" style="${selectedStyle(null, this._config)}">${esc(String(label).toUpperCase())}</button>`;
  }

  _renderFaults() {
    const out = [];
    for (const f of this._config.faults ?? []) {
      const s = this._hass.states[f?.entity];
      if (!s) continue;
      const on = f.state != null ? s.state === String(f.state) : s.state === 'on';
      if (!on && f.hide_inactive !== false) continue;
      const label = f.name ?? s.attributes.friendly_name ?? f.entity;
      out.push(
        `<span class="fault ${on ? 'on' : ''}" data-entity="${esc(f.entity)}">${esc(String(label).toUpperCase())}</span>`,
      );
    }
    return out.length ? `<div class="faults">${out.join('')}</div>` : '';
  }

  _renderReadout(stateObj) {
    const c = this._config;
    const items = c.readout ?? DEFAULT_READOUT;
    const cells = [];
    for (const key of items) {
      const r = Object.prototype.hasOwnProperty.call(READINGS, key) ? READINGS[key] : null;
      const value = r ? r.value(this, stateObj) : attributeReading(this, stateObj, key);
      if (value == null) continue;
      const label = r ? this._label(r.label) : String(key).replace(/_/g, ' ').toUpperCase();
      const color = r?.color?.(this, stateObj) ?? '';
      cells.push(
        `<div class="rk">${esc(label)}</div><div class="rv" ${color ? `style="color:${color}"` : ''}>${esc(value)}</div>`,
      );
    }
    return cells.length ? `<div class="readout">${cells.join('')}</div>` : '';
  }

  _renderBar(a) {
    const sp = this._setpoints();
    const { min, max } = this._limits();
    const c = this._config;
    const tickList = ticks(min, max, this._tickBudget());
    const tickHtml = tickList
      .map((t) => tickHtmlFor(percent(t, min, max), formatNumber(t, decimalsForStep(t))))
      .join('');
    let fill = '';
    let caps = '';
    if (sp.mode === 'dual') {
      const l = percent(sp.low, min, max);
      const h = percent(sp.high, min, max);
      fill = `<div class="band" style="--a:${l};--b:${h};background:linear-gradient(var(--dir), ${colorFor('heat', c)}, ${colorFor('cool', c)})"></div>
        <div class="edge" style="--p:${l};background:${colorFor('heat', c)}"></div>
        <div class="edge" style="--p:${h};background:${colorFor('cool', c)}"></div>`;
      caps = `<div class="cap lo" style="--p:${l};color:${colorFor('heat', c)}">${esc(this._label('heat'))}</div>
        <div class="cap hi" style="--p:${h};color:${colorFor('cool', c)}">${esc(this._label('cool'))}</div>`;
    } else if (sp.mode === 'single') {
      ({ fill, caps } = singleFillHtml(
        percent(sp.temp, min, max),
        colorFor(this._stateObj.state, c),
        this._label('target'),
      ));
    }
    const now = isNum(a.current_temperature)
      ? nowHtml(percent(Number(a.current_temperature), min, max), this._label('now'))
      : '';
    return this._barShell(caps, fill, now, tickHtml, min, max);
  }

  _barShell(caps, fill, now, tickHtml, min, max) {
    return `<div class="barwrap">
      <div class="caps">${caps}</div>
      <div class="bar" data-act="bar" role="slider" aria-valuemin="${min}" aria-valuemax="${max}" aria-orientation="${orientationOf(this._config) === 'vertical' ? 'vertical' : 'horizontal'}">
        <div class="trackbg"></div>${fill}${now}
      </div>
      <div class="ticks">${tickHtml}</div>
    </div>`;
  }

  _renderViewToggle() {
    const s = this._stateObj;
    if (!hasViewToggle(s.state, s.attributes, this._config) || !this._show('humidity')) return '';
    const view = this._view();
    const c = this._config;
    const btn = (v, label, key) =>
      `<button class="pill sm ${view === v ? 'on' : ''}" style="${selectedStyle(key, c)}" data-act="view" data-view="${v}" aria-pressed="${view === v}">${esc(label)}</button>`;
    return `<div class="viewtoggle">${btn('temperature', this._label('temperature_view'), s.state)}${btn('humidity', this._label('humidity_view'), 'humidity')}</div>`;
  }

  _renderHumidityBar(a) {
    const c = this._config;
    const { min, max } = humidityLimits(a, c);
    const target = Number(this._pending?.humidity ?? a.humidity);
    const col = colorFor('humidity', c);
    const tickHtml = ticks(min, max, this._tickBudget())
      .map((t) => tickHtmlFor(percent(t, min, max), `${formatNumber(t, 0)}%`))
      .join('');
    const { fill, caps } = singleFillHtml(percent(target, min, max), col, this._label('target'));
    const now = isNum(a.current_humidity)
      ? nowHtml(percent(Number(a.current_humidity), min, max), this._label('now'))
      : '';
    return this._barShell(caps, fill, now, tickHtml, min, max);
  }

  /** One ▼ value ▲ control. `which` is the setpoint the arrows move. */
  _stepper(which, label, value, color, pending, unit = this._unit) {
    return `<div class="stepper" style="--c:${color}">
      <div class="slabel">${esc(label)}</div>
      <button class="arrow down" data-act="nudge" data-which="${which}" data-dir="-1" aria-label="${esc(label)} down">▼</button>
      <div class="sval ${pending ? 'pending' : ''}">${esc(value)}<small>${esc(unit)}</small></div>
      <button class="arrow up" data-act="nudge" data-which="${which}" data-dir="1" aria-label="${esc(label)} up">▲</button>
    </div>`;
  }

  _renderSteppers() {
    const sp = this._setpoints();
    const c = this._config;
    const p = this._pending ?? {};
    if (sp.mode === 'dual') {
      return `<div class="steppers">
        ${this._stepper('low', this._label('heat'), this._fmtTemp(sp.low), colorFor('heat', c), p.low != null)}
        ${this._stepper('high', this._label('cool'), this._fmtTemp(sp.high), colorFor('cool', c), p.high != null)}
      </div>`;
    }
    if (sp.mode === 'single') {
      const col = colorFor(this._stateObj.state, c);
      return `<div class="steppers single">${this._stepper('single', this._label('target'), this._fmtTemp(sp.temp), col, p.temp != null)}</div>`;
    }
    return '';
  }

  _renderHumidity(a) {
    const pending = this._pending?.humidity != null;
    const value = formatNumber(this._pending?.humidity ?? a.humidity, 0) ?? this._config.fallback;
    const color = colorFor('humidity', this._config);
    return `<div class="steppers single">${this._stepper('humidity', this._label('target_humidity'), value, color, pending, '%')}</div>`;
  }

  _renderGroup(row, stateObj) {
    const c = this._config;
    const group = row.key;
    let options = filterOptions(stateObj.attributes[group], c[group]);
    if (group === 'hvac_modes' && !Array.isArray(c[group])) options = sortHvacModes(options);
    if (options.length === 0) return '';
    const current = currentMode(row, stateObj);
    // HVAC modes stay buttons by default (at most 7 values); other rows switch to a dropdown past 6.
    const style =
      c.styles?.[group] ?? (group !== 'hvac_modes' && options.length > DROPDOWN_OVER ? 'dropdown' : 'buttons');
    const showLabel = group !== 'hvac_modes' || c.show_mode_label === true;
    const label = showLabel ? `<div class="glabel">${esc(this._label(group))}</div>` : '';
    if (style === 'dropdown') {
      const opts = options
        .map(
          (o) => `<option value="${esc(o)}" ${o === current ? 'selected' : ''}>${esc(prettyName(o, c.names))}</option>`,
        )
        .join('');
      return `<div class="group">${label}<select data-act="mode" data-group="${group}">${opts}</select></div>`;
    }
    const names = options.map((o) => prettyName(o, c.names));
    const btns = options
      .map((o, i) => {
        const on = o === current;
        return `<button class="pill ${on ? 'on' : ''}" style="${selectedStyle(o, c)}" data-act="mode" data-group="${group}" data-value="${esc(o)}" aria-pressed="${on}" title="${esc(names[i])}"><span>${esc(names[i])}</span></button>`;
      })
      .join('');
    return `<div class="group">${label}<div class="pills" style="--min:${pillMinWidth(names)}px">${btns}</div></div>`;
  }

  _renderSensors() {
    const rows = [];
    for (const s of this._config.sensors ?? []) {
      const st = this._hass.states[s?.entity];
      if (!st) continue;
      let v = s.attribute ? st.attributes[s.attribute] : st.state;
      if (isNum(v) && isNum(s.decimals)) v = formatNumber(v, Number(s.decimals));
      const unit = s.unit ?? (s.attribute ? '' : (st.attributes.unit_of_measurement ?? ''));
      const label = s.name ?? st.attributes.friendly_name ?? s.entity;
      rows.push(
        `<div class="rk" data-entity="${esc(s.entity)}">${esc(String(label).toUpperCase())}</div><div class="rv" data-entity="${esc(s.entity)}">${esc(String(v).toUpperCase())}${esc(unit)}</div>`,
      );
    }
    return rows.length ? `<div class="readout sensors">${rows.join('')}</div>` : '';
  }

  _bind() {
    const root = this.shadowRoot;
    /** The card's elements matching a selector, as HTML elements (with dataset and style). */
    const all = (selector) => /** @type {HTMLElement[]} */ ([...root.querySelectorAll(selector)]);
    all('[data-act="nudge"]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this._nudge(b.dataset.which, Number(b.dataset.dir));
      }),
    );
    all('button[data-act="mode"]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this._setMode(b.dataset.group, b.dataset.value);
      }),
    );
    all('select[data-act="mode"]').forEach((s) =>
      s.addEventListener('change', (e) => {
        e.stopPropagation();
        this._setMode(s.dataset.group, /** @type {HTMLSelectElement} */ (s).value);
      }),
    );
    root.querySelector('[data-act="bar"]')?.addEventListener('click', (e) => this._barTap(e));
    // Size each mode row to its longest name as actually drawn (the font
    // comes from the theme, so the estimate in pillMinWidth can be short).
    // Measure again once web fonts have loaded: before that the names are
    // drawn in a fallback font of a different width.
    const fit = () =>
      all('.pills').forEach((row) => {
        const spans = [...row.querySelectorAll('.pill > span')];
        if (!spans.length) return;
        const widest = Math.max(...spans.map((sp) => sp.scrollWidth));
        if (widest > 0) row.style.setProperty('--min', `${Math.ceil(widest) + 22}px`);
      });
    requestAnimationFrame(fit);
    document.fonts?.ready.then(() => requestAnimationFrame(fit));
    all('[data-act="view"]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this._chosenView = b.dataset.view;
        this._render();
      }),
    );
    root
      .querySelector('[data-act="title"] .title')
      ?.addEventListener('click', () => this._action(this._config.tap_action, this._config.entity));
    root.querySelector('[data-act="toggle"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this._hass.callService('homeassistant', 'toggle', { entity_id: this._config.toggle.entity });
    });
    all('[data-entity]').forEach((el) =>
      el.addEventListener('click', () => fire(this, 'hass-more-info', { entityId: el.dataset.entity })),
    );
  }
}

/* ------------------------------------------------------------------------ */
/* Styles                                                                   */
/* ------------------------------------------------------------------------ */

const STYLE = `<style>
:host { display:block; }
.card {
  background: var(--bg, transparent);
  color: var(--lcars-text-light, var(--primary-text-color, #fff));
  font-family: var(--lcars-font, 'Antonio'), var(--lcars-fallback-font, 'Antonio'), var(--ha-font-family-body, sans-serif);
  text-transform: uppercase;
  letter-spacing: .02em;
  overflow: hidden;
}
.body { display:flex; flex-direction:column; gap:12px; min-width:0; container:body / inline-size; }
/* A narrow card gives the readings two columns instead of four. */
@container body (max-width: 300px) { .readout { grid-template-columns: max-content minmax(0,1fr); } }
.framed .body { flex:1; padding:6px 8px 6px 0; }
/*
 * The LCARS frame. Its sizes are variables so a layout can change them in
 * one place. --x is the side the frame sits on and --away the side of each
 * elbow's inner curve; .right swaps both.
 */
.framed {
  --elbow-w:150px;   /* width of the top and bottom elbows */
  --side-w:24px;     /* width of the side bar */
  --head-h:44px;     /* height of the header: top elbow and title row */
  --head-bar:12px;   /* thickness of the bar along the top */
  --foot-h:28px;     /* height of the footer: the bottom elbow */
  --foot-bar:10px;   /* thickness of the bar along the bottom */
  --frame-gap:6px;   /* gap between an elbow and its bar */
  --outer-top:32px;  --inner-top:18px;    /* top elbow radii */
  --outer-bottom:24px; --inner-bottom:14px; /* bottom elbow radii */
  --x:left; --away:100%;
}
.framed.right { --x:right; --away:0%; }
.head { position:relative; display:flex; gap:var(--frame-gap); height:var(--head-h); }
.elbow { flex:0 0 var(--elbow-w); background:var(--frame); }
.elbow.top {
  border-top-left-radius:var(--outer-top);
  --mask: linear-gradient(#000 0 0) var(--x) top / 100% var(--head-bar) no-repeat,
    linear-gradient(#000 0 0) var(--x) top / var(--side-w) 100% no-repeat,
    radial-gradient(circle at var(--away) 100%, transparent calc(var(--inner-top) - 1px), #000 var(--inner-top))
      var(--x) var(--side-w) top var(--head-bar) / var(--inner-top) var(--inner-top) no-repeat;
  -webkit-mask:var(--mask); mask:var(--mask);
}
.elbow.bottom {
  border-bottom-left-radius:var(--outer-bottom);
  --mask: linear-gradient(#000 0 0) var(--x) bottom / 100% var(--foot-bar) no-repeat,
    linear-gradient(#000 0 0) var(--x) top / var(--side-w) 100% no-repeat,
    radial-gradient(circle at var(--away) 0%, transparent calc(var(--inner-bottom) - 1px), #000 var(--inner-bottom))
      var(--x) var(--side-w) bottom var(--foot-bar) / var(--inner-bottom) var(--inner-bottom) no-repeat;
  -webkit-mask:var(--mask); mask:var(--mask);
}
.right .head, .right .mid, .right .foot { flex-direction:row-reverse; }
.right .elbow.top { border-top-left-radius:0; border-top-right-radius:var(--outer-top); }
.right .elbow.bottom { border-bottom-left-radius:0; border-bottom-right-radius:var(--outer-bottom); }
/* The title row starts just past the top elbow. */
.right .hrow { left:8px; right:calc(var(--elbow-w) + 10px); flex-direction:row-reverse; }
.right.framed .body { padding:6px 0 6px 8px; }
.hbar { flex:1; height:var(--head-bar); background:var(--frame); }
.hrow { position:absolute; left:calc(var(--elbow-w) + 10px); right:8px; bottom:0; display:flex; align-items:flex-end; justify-content:flex-end; gap:10px; }
/* Antonio's letters reach just below the baseline, which sits on the bottom of a
   line-height:1 box: the padding gives overflow:hidden room for them, and the
   negative margin keeps the text where it was. */
.hrow .title { font-size:24px; line-height:1; color:var(--frame); cursor:pointer; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; padding-bottom:0.2em; margin-bottom:-0.2em; }
.lamp { width:28px; height:14px; border-radius:7px; margin-bottom:4px; flex:0 0 auto; }
.lamp.pulse { animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity:.25; } }
@media (prefers-reduced-motion: reduce) { .lamp.pulse { animation:none; } }
.mid { display:flex; gap:10px; }
.side { flex:0 0 var(--side-w); background:var(--frame); }
.foot { display:flex; gap:var(--frame-gap); height:var(--foot-h); }
.fbar { flex:1; height:var(--foot-bar); align-self:flex-end; background:var(--frame); }
.warn { color:${COLORS.fault}; font-size:20px; padding:12px 0; }
.readout { display:grid; grid-template-columns: max-content minmax(0,1fr) max-content minmax(0,1fr); gap:2px 14px; font-size:18px; align-items:baseline; }
.readout .rk { color:var(--lbl); }
.readout .rv { color:var(--val); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.readout.sensors .rk, .readout.sensors .rv { cursor:pointer; }
.barwrap { position:relative; padding-top:4px; --dir:90deg; }
.caps { position:relative; height:18px; font-size:13px; }
/*
 * A label stays inside the bar at every setpoint. TARGET's anchor slides with
 * it: its left end at 0 %, its centre at 50 %, its right end at 100 %.
 * HEAT ends 4px before its edge and COOL starts 4px after its own: each spans
 * the bar with a spacer that gives way near an end, so the label stops there.
 */
.cap { position:absolute; left:calc(var(--p) * 1%); transform:translateX(calc(var(--p) * -1%)); white-space:nowrap; }
.cap.lo, .cap.hi { left:0; right:0; transform:none; display:flex; }
.cap.lo { justify-content:flex-end; }
.cap.lo::after { content:''; flex:0 1 calc((100 - var(--p)) * 1% + 4px); }
.cap.hi::before { content:''; flex:0 1 calc(var(--p) * 1% + 4px); }
.bar { position:relative; height:26px; cursor:pointer; }
.trackbg { position:absolute; inset:0; background:var(--track); border-radius:13px; opacity:.55; }
.band { position:absolute; top:0; bottom:0; left:calc(var(--a) * 1%); width:calc((var(--b) - var(--a)) * 1%); }
.edge { position:absolute; left:calc(var(--p) * 1%); top:-4px; bottom:-4px; width:6px; margin-left:-3px; border-radius:3px; }
.now { position:absolute; left:calc(var(--p) * 1%); top:-2px; bottom:-2px; transform:translateX(-50%); display:flex; flex-direction:column; align-items:center; pointer-events:none; }
.now i { width:3px; flex:1; background:${COLORS.now}; box-shadow:0 0 4px #000; }
.now span { position:absolute; left:7px; top:50%; transform:translateY(-50%); font-size:12px; color:${COLORS.now}; text-shadow:0 0 3px #000, 0 0 3px #000; }
.ticks { position:relative; height:16px; margin-top:4px; font-size:11px; color:var(--lbl); }
.tick { position:absolute; left:calc(var(--p) * 1%); transform:translateX(-50%); }
.tick::before { content:''; position:absolute; left:50%; top:-6px; width:1px; height:5px; background:var(--lbl); }
.tick.start { transform:none; } .tick.start::before { left:0; }
.tick.end { transform:translateX(-100%); } .tick.end::before { left:auto; right:0; }
/*
 * Side by side, each half the width; a stepper that would be narrower than
 * its ▼ value ▲ wraps onto its own line. A single stepper keeps to the left half.
 */
.steppers { display:flex; flex-wrap:wrap; gap:12px 28px; }
.steppers > .stepper { flex:1 1 0; }
.steppers.single > .stepper { flex:0 1 calc((100% - 28px) / 2); }
.stepper { display:grid; grid-template-columns: minmax(30px,52px) auto minmax(30px,52px); grid-template-rows: auto 44px; align-items:center; column-gap:6px; row-gap:2px; }
.slabel { grid-column: 1 / -1; color:var(--c); font-size:15px; text-align:center; line-height:1.1; }
.arrow { height:44px; border:none; background:var(--c); color:var(--lcars-text-dark, #000); font:inherit; font-size:20px; cursor:pointer; padding:0; }
.arrow.down { border-radius:22px 0 0 22px; }
.arrow.up { border-radius:0 22px 22px 0; }
.arrow:active { filter:brightness(1.4); }
.sval { text-align:center; font-size:34px; line-height:1; color:var(--c); white-space:nowrap; }
.sval small { font-size:14px; margin-left:2px; }
.sval.pending { animation: blink .8s steps(2) infinite; }
@keyframes blink { 50% { opacity:.45; } }
@media (prefers-reduced-motion: reduce) { .sval.pending { animation:none; text-decoration:underline; } }
.group { display:flex; flex-direction:column; gap:4px; }
.glabel { color:var(--lbl); font-size:13px; }
.pills { display:grid; grid-template-columns:repeat(auto-fit, minmax(var(--min, 76px), 1fr)); gap:6px; }
.pill { height:40px; border:none; border-radius:20px; background:var(--inactive); color:var(--lcars-text-light, #fff); font:inherit; font-size:16px; text-align:right; padding:0 10px 4px; display:flex; align-items:flex-end; justify-content:flex-end; cursor:pointer; white-space:nowrap; overflow:hidden; min-width:0; }
.pill > span { overflow:hidden; text-overflow:ellipsis; }
.pill.on { background:var(--c); color:var(--t, var(--lcars-text-dark, #000)); }
.pill:active { filter:brightness(1.3); }
.viewtoggle { display:flex; justify-content:flex-end; gap:6px; margin-bottom:-8px; }
.pill.sm { height:26px; font-size:14px; padding:0 12px 2px; border-radius:13px; min-width:90px; }
.toggle { height:22px; font-size:13px; padding:0 10px 2px; margin-bottom:4px; flex:0 0 auto; }
select { height:40px; border:none; border-radius:20px; background:var(--inactive); color:var(--lcars-text-light, #fff); font:inherit; font-size:16px; padding:0 14px; text-transform:uppercase; }
.faults { display:flex; flex-wrap:wrap; gap:6px; }
.fault { background:var(--inactive); color:var(--lcars-text-light,#fff); border-radius:12px; padding:2px 12px; font-size:14px; cursor:pointer; }
.fault.on { background:${COLORS.fault}; animation: pulse 1.2s ease-in-out infinite; }
.compact .sval { font-size:28px; }
.compact .arrow { height:38px; }

/* Horizontal: two columns. A narrow column gives the readings two columns instead of four. */
.horizontal .body { flex-direction:row; align-items:flex-start; gap:12px 24px; }
.horizontal .col { flex:1 1 0; min-width:0; display:flex; flex-direction:column; gap:12px; container-type:inline-size; }
@container (max-width: 380px) { .readout { grid-template-columns: max-content minmax(0,1fr); } }

/* Vertical: narrow, the readings in one column, the bar upright beside the steppers. */
.vertical.framed { --elbow-w:90px; }
.vertical .hrow .title { font-size:20px; }
.vertical .readout { grid-template-columns: max-content minmax(0,1fr); }
.vertical .steppers { flex-direction:column; justify-content:center; container:steppers / inline-size; }
.vertical .steppers > .stepper { flex:none; }
/* Too narrow for ▼ value ▲ in a row: stack them, ▲ on top. */
@container steppers (max-width: 139px) {
  .stepper { grid-template-columns:1fr; grid-template-rows:auto 36px auto 36px; grid-template-areas:'label' 'up' 'value' 'down'; }
  .slabel { grid-area:label; }
  .arrow { height:36px; }
  .arrow.up { grid-area:up; border-radius:18px 18px 0 0; }
  .sval { grid-area:value; padding:4px 0; }
  .arrow.down { grid-area:down; border-radius:0 0 18px 18px; }
}
.upright { display:grid; grid-template-columns:auto minmax(0,1fr); gap:16px; min-height:260px; }
.upright > .controls { display:flex; flex-direction:column; justify-content:center; gap:12px; min-width:0; }
.controls .viewtoggle { justify-content:stretch; margin:0; }
.controls .viewtoggle .pill.sm { flex:1 1 0; min-width:0; justify-content:center; padding:0 6px 2px; }
.vertical .barwrap { --dir:0deg; display:grid; grid-template-columns:auto 34px auto; grid-template-areas:'ticks bar caps'; padding:8px 0; }
.vertical .bar { grid-area:bar; height:auto; }
.vertical .trackbg { border-radius:17px; }
.vertical .ticks { grid-area:ticks; width:28px; height:auto; margin:0 6px 0 0; }
.vertical .caps { grid-area:caps; width:44px; height:auto; margin-left:6px; }
.vertical .band { top:auto; left:0; right:0; width:auto; bottom:calc(var(--a) * 1%); height:calc((var(--b) - var(--a)) * 1%); }
.vertical .edge { left:-4px; right:-4px; top:auto; width:auto; height:6px; margin:0 0 -3px; bottom:calc(var(--p) * 1%); }
.vertical .now { left:-2px; right:-2px; top:auto; bottom:calc(var(--p) * 1%); height:3px; transform:translateY(50%); flex-direction:row; }
.vertical .now i { width:auto; height:3px; }
.vertical .now span { left:50%; top:auto; bottom:6px; transform:translateX(-50%); }
.vertical .cap { left:0; bottom:calc(var(--p) * 1%); transform:translateY(50%); }
/* HEAT below its edge, COOL above; the spacers work as across, turned upright. */
.vertical .cap.lo, .vertical .cap.hi { top:0; bottom:0; transform:none; flex-direction:column; }
.vertical .cap.lo { justify-content:flex-start; }
.vertical .cap.lo::after { order:-1; flex-basis:calc((100 - var(--p)) * 1%); }
.vertical .cap.hi { justify-content:flex-end; }
.vertical .cap.hi::before { order:1; flex-basis:calc(var(--p) * 1%); }
.vertical .tick { left:auto; right:0; bottom:calc(var(--p) * 1%); transform:translateY(50%); padding-right:6px; }
.vertical .tick::before { left:auto; right:0; top:50%; width:4px; height:1px; }
.vertical .tick.start { transform:none; }
.vertical .tick.start::before { top:auto; bottom:0; }
.vertical .tick.end { transform:translateY(100%); }
.vertical .tick.end::before { left:auto; top:0; }
</style>`;

/* ------------------------------------------------------------------------ */
/* Editor                                                                   */
/* ------------------------------------------------------------------------ */

export class LcarsThermostatCardEditor extends Base {
  setConfig(config) {
    this._config = config;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  _schema() {
    const a = this._hass?.states?.[this._config?.entity]?.attributes ?? {};
    const multi = (list) => ({
      select: { multiple: true, mode: 'list', options: (list ?? []).map((v) => ({ value: v, label: prettyName(v) })) },
    });
    const groups = MODE_ROWS.filter((r) => a[r.key]?.length).map((r) => ({ name: r.key, selector: multi(a[r.key]) }));
    return [
      { name: 'entity', required: true, selector: { entity: { domain: 'climate' } } },
      { name: 'name', selector: { text: {} } },
      {
        type: 'grid',
        name: '',
        schema: [
          {
            name: 'layout',
            selector: {
              select: {
                mode: 'dropdown',
                options: [
                  { value: 'full', label: 'Full' },
                  { value: 'compact', label: 'Compact' },
                ],
              },
            },
          },
          {
            name: 'frame',
            selector: {
              select: {
                mode: 'dropdown',
                options: [
                  { value: 'left', label: 'Left' },
                  { value: 'right', label: 'Right' },
                  { value: 'none', label: 'None' },
                ],
              },
            },
          },
          {
            name: 'orientation',
            selector: {
              select: {
                mode: 'dropdown',
                options: [
                  { value: 'default', label: 'Default' },
                  { value: 'horizontal', label: 'Horizontal' },
                  { value: 'vertical', label: 'Vertical' },
                ],
              },
            },
          },
        ],
      },
      {
        type: 'expandable',
        name: '',
        title: 'Temperature',
        schema: [
          {
            type: 'grid',
            name: '',
            schema: [
              { name: 'step', selector: { number: { min: 0.1, max: 5, step: 0.1, mode: 'box' } } },
              { name: 'decimals', selector: { number: { min: 0, max: 2, mode: 'box' } } },
              { name: 'min', selector: { number: { mode: 'box', step: 0.5 } } },
              { name: 'max', selector: { number: { mode: 'box', step: 0.5 } } },
              { name: 'gap', selector: { number: { min: 0, max: 10, step: 0.5, mode: 'box' } } },
              {
                name: 'debounce',
                selector: { number: { min: 0, max: 5000, step: 100, mode: 'box', unit_of_measurement: 'ms' } },
              },
            ],
          },
        ],
      },
      {
        type: 'expandable',
        name: '',
        title: 'Humidity',
        schema: [
          {
            type: 'grid',
            name: '',
            schema: [
              {
                name: 'humidity_step',
                selector: { number: { min: 1, max: 10, step: 1, mode: 'box', unit_of_measurement: '%' } },
              },
              {
                name: 'humidity_min',
                selector: { number: { min: 0, max: 100, step: 1, mode: 'box', unit_of_measurement: '%' } },
              },
              {
                name: 'humidity_max',
                selector: { number: { min: 0, max: 100, step: 1, mode: 'box', unit_of_measurement: '%' } },
              },
            ],
          },
        ],
      },
      ...(groups.length ? [{ type: 'expandable', name: '', title: 'Modes shown (empty = all)', schema: groups }] : []),
    ];
  }

  _render() {
    if (!this._hass || !this._config) return;
    if (!this._form) {
      // Home Assistant's form element; its properties are not in the DOM types.
      this._form = /** @type {any} */ (document.createElement('ha-form'));
      this._form.computeLabel = (s) =>
        ({
          entity: 'Entity',
          name: 'Name',
          layout: 'Layout',
          frame: 'LCARS frame',
          orientation: 'Orientation',
          step: 'Step',
          decimals: 'Decimals',
          min: 'Minimum',
          max: 'Maximum',
          gap: 'Minimum heat/cool gap',
          humidity_step: 'Step',
          humidity_min: 'Minimum',
          humidity_max: 'Maximum',
          debounce: 'Send delay',
          ...Object.fromEntries(MODE_ROWS.map((r) => [r.key, r.editorLabel])),
        })[s.name] ?? s.name;
      this._form.addEventListener('value-changed', (/** @type {CustomEvent} */ ev) => {
        const cfg = { ...ev.detail.value };
        if (cfg.frame === 'none') cfg.frame = false;
        if (cfg.orientation === 'default') delete cfg.orientation;
        for (const k of Object.keys(cfg)) {
          if (cfg[k] === '' || cfg[k] === undefined || (Array.isArray(cfg[k]) && cfg[k].length === 0)) delete cfg[k];
        }
        this._config = cfg;
        fire(this, 'config-changed', { config: cfg });
      });
      this.appendChild(this._form);
    }
    this._form.hass = this._hass;
    this._form.data = {
      layout: 'full',
      ...this._config,
      frame: frameSide(this._config.frame) ?? 'none',
      orientation: orientationOf(this._config),
    };
    this._form.schema = this._schema();
  }
}

/* ------------------------------------------------------------------------ */
/* Registration                                                             */
/* ------------------------------------------------------------------------ */

if (globalThis.customElements) {
  if (!customElements.get(CARD_TAG)) customElements.define(CARD_TAG, LcarsThermostatCard);
  if (!customElements.get(EDITOR_TAG)) customElements.define(EDITOR_TAG, LcarsThermostatCardEditor);
  // Home Assistant's card picker reads window.customCards.
  const w = /** @type {any} */ (window);
  w.customCards = w.customCards || [];
  if (!w.customCards.some((c) => c.type === CARD_TAG)) {
    w.customCards.push({
      type: CARD_TAG,
      name: 'LCARS Thermostat',
      description:
        'LCARS-style thermostat for any climate entity: comfort-band bar, ▲/▼ setpoint steppers, modes, presets, fan and swing.',
      preview: true,
      documentationURL: 'https://github.com/dskindell/ha-lcars-thermostat-card',
    });
  }
  console.info(
    `%c LCARS-THERMOSTAT-CARD %c ${VERSION} `,
    'background:#ff9966;color:#000;font-weight:700',
    'background:#000;color:#ff9966',
  );
}
