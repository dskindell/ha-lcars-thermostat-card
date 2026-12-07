# LCARS Thermostat Card

> **Built with AI assistance.** This card was developed with heavy use of an AI coding assistant. The maintainer decided what to build and tested each change on a real Home Assistant dashboard; most of the code, tests and documentation were written by the AI, and checked with the automated test suite. Review it as you would any other code before relying on it.

A thermostat card for Home Assistant in the LCARS style, for any `climate` entity.

![LCARS Thermostat Card in the HA-LCARS Picard I theme](docs/layout-default.png)

- **Comfort-band bar.** The thermostat's whole range, with the heat-to-cool band (or the single target) and a **NOW** marker at the room temperature. Tap the bar to move the nearest setpoint there.
- **▼ ▲ steppers** for each setpoint. Taps are collected and sent as one change after a short delay, and the value blinks until the thermostat confirms it.
- **Dual setpoints** (`heat_cool`) and **single setpoints** (heat, cool, auto with a target), picked from what the entity reports. Heat can't pass cool; an optional minimum gap keeps them apart.
- **HVAC modes, presets, fan modes, swing and horizontal swing**, as LCARS pill buttons or a dropdown. Show all, or pick and order the ones you want, and rename any of them.
- **Humidity mode.** In dry mode the bar switches to humidity: the target and a NOW marker at the room humidity, with a target humidity stepper. In auto mode a **TEMP / HUMIDITY** switch above the bar picks which one you set. Both modes can be changed.
- **Readings**: room temperature, humidity and what the system is doing (heating, cooling, idle); the mode, preset or fan, or any other attribute, can be added. A status lamp pulses while it heats or cools.
- **Extra sensor rows**, **fault lamps** (window open, filter, low battery) and a **header toggle** for a related switch.
- **Follows your theme.** Colours come from the [HA-LCARS](https://github.com/th3jesta/ha-lcars) variables (`--lcars-*`) and work without it too. Every colour can be overridden.
- **Three orientations**: the default single column, a **horizontal** card for wide spaces, and a narrow **vertical** card with an upright bar.
- **Visual editor**, a compact layout, and a frameless mode for placing it inside your own LCARS frame (for example an LCARdS layout).

## Screenshots

### Layouts

The layouts below are shown in the [HA-LCARS](https://github.com/th3jesta/ha-lcars) themes **LCARS Picard I** (grey frame) and **LCARS TNG** (wheat frame). The card takes its colours from whichever theme you use.

**Default** (theme **LCARS Picard I**, shown at the top): readings, the comfort-band bar, setpoints and modes in one column.

**Horizontal** (`orientation: horizontal`, theme **LCARS TNG**): readings, the bar and setpoints beside the mode buttons, for a wide space such as a panel view or a full-width card. In a narrow column the readings switch to two columns.

![Horizontal orientation in the LCARS TNG theme](docs/layout-horizontal.png)

**Vertical** (`orientation: vertical`, theme **LCARS Picard I**): a narrow card, with the bar upright beside the setpoints. Tap the bar to move the nearest setpoint there, as on the horizontal bar.

![Vertical orientation in the LCARS Picard I theme](docs/layout-vertical.png)

**Compact** (`layout: compact`, theme **LCARS TNG**): the bar, the setpoints and the mode buttons, without the readings and sensors.

![Compact layout in the LCARS TNG theme](docs/layout-compact.png)

**Mirrored frame** (`frame: right`, theme **LCARS Picard I**): the side bar and elbows on the right and the title on the left.

![Mirrored frame in the LCARS Picard I theme](docs/layout-frame-right.png)

**Frameless** (`frame: false`, theme **LCARS TNG**), for placing inside your own LCARS frame:

![Frameless card in the LCARS TNG theme](docs/layout-frameless.png)

### Features

**Auto mode**, with the **TEMP / HUMIDITY** switch above the bar:

![Auto mode with the TEMP / HUMIDITY switch](docs/auto-humidity-switch.png)

**Humidity view**, as shown in dry mode: target humidity on the bar and a NOW marker at the room humidity.

![Humidity view](docs/humidity.png)

**Single setpoint**, in heat mode while heating, with the frame on the right.

![Single setpoint](docs/single-setpoint.png)

<!-- ha-marketplace:exclude-start -->
## Install

### Marketplace (Home Assistant 2026.11 and later)

[![Open your Home Assistant instance and open this repository in the Marketplace.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=dskindell&repository=ha-lcars-thermostat-card&category=plugin)

Or: **Settings** > **Marketplace** > **Add from link**, enter `dskindell/ha-lcars-thermostat-card`, then install **LCARS Thermostat Card**. The Marketplace registers the dashboard resource for you.

### Manual

Copy `dist/ha-lcars-thermostat-card.js` to `config/www/`, then add it under **Settings** > **Dashboards** > **Resources** as a JavaScript module at `/local/ha-lcars-thermostat-card.js`.
<!-- ha-marketplace:exclude-end -->

## Use

```yaml
type: custom:ha-lcars-thermostat-card
entity: climate.home
```

Everything else is optional. A fuller example:

```yaml
type: custom:ha-lcars-thermostat-card
entity: climate.home
name: Environmental Controls
hvac_modes: [heat_cool, auto, off]
preset_modes: [home, away, sleep, eco]
names:
  heat_cool: Auto range
  "off": Standby
gap: 2
sensors:
  - entity: sensor.outdoor_temperature
    name: Exterior
  - entity: climate.home
    attribute: hvac_action_reason
    name: Reason
faults:
  - entity: binary_sensor.window_open
    name: Window open
toggle:
  entity: switch.hvac_fan_circulate
  name: Circulate
```

## Options

| Option | Default | Description |
|---|---|---|
| `entity` | required | A `climate` entity |
| `name` | entity name | Title in the header |
| `layout` | `full` | `full` or `compact` (compact hides the readings and the sensors; `show: {bar: false}` hides the bar too) |
| `orientation` | `default` | `default` (one column), `horizontal` (readings and controls beside the modes, for wide spaces) or `vertical` (narrow, with an upright bar). Works with `layout` and `frame` |
| `frame` | `left` | Which side the LCARS frame (side bar and elbows) sits on: `left` or `right`. `false` for a bare card inside your own frame. `true` still means `left` |
| `background` | transparent | Card background, any CSS colour |
| `step` | entity's `target_temp_step`, else 0.5 °C / 1 °F | How far one ▼/▲ tap moves a setpoint |
| `min`, `max` | entity's `min_temp`, `max_temp` | Range of the bar and the steppers. Narrows the thermostat's own range but never widens it, since the thermostat would reject values outside it |
| `gap` | `0` | Smallest allowed distance between heat and cool. Moving one past it pushes the other |
| `decimals` | from the step | Decimal places for setpoints |
| `unit` | Home Assistant's unit | Unit shown after setpoints |
| `debounce` | `1000` | Milliseconds to wait after the last tap before sending the change |
| `bar_tap` | `true` | `false` turns off moving a setpoint by tapping the bar |
| `fallback` | `N/A` | Text when a value is missing |
| `hvac_modes`, `preset_modes`, `fan_modes`, `swing_modes`, `swing_horizontal_modes` | all the entity offers | A list picks and orders the buttons; `false` hides the row |
| `styles` | buttons; preset, fan and swing rows switch to a dropdown over 6 options | Per row: `buttons` or `dropdown`, for example `styles: {fan_modes: dropdown}` |
| `show_mode_label` | `false` | Show the MODE label above the HVAC mode row |
| `names` | built-in | Rename any mode, preset, fan or swing value, for example `names: {eco: Economy}` |
| `labels` | built-in | Rename the card's own words: `heat`, `cool`, `target`, `interior`, `humidity`, `target_humidity`, `status`, `mode`, `preset`, `fan`, `swing`, `now`, `unavailable`, `temperature_view`, `humidity_view`, and the row labels `preset_modes`, `fan_modes`, `swing_modes`, `swing_horizontal_modes` |
| `readout` | temperature, humidity, action | Which readings to show, in order: `current_temperature`, `current_humidity`, `hvac_action`, `hvac_mode`, `preset_mode`, `fan_mode`, `swing_mode`, `target_humidity`, or any attribute name |
| `show` | all on | Hide parts: `name`, `readout`, `bar`, `setpoints`, `humidity` (the humidity view and its switch), `hvac_modes`, `preset_modes`, `fan_modes`, `swing_modes`, `swing_horizontal_modes`, `sensors`, `faults` (for example `show: {bar: false}`) |
| `humidity_step` | entity's `target_humidity_step`, else 1 | Step for the target humidity stepper |
| `humidity_min`, `humidity_max` | entity's `min_humidity`, `max_humidity` | Range of the humidity bar and stepper. Like `min`/`max`, it can narrow the thermostat's range but not widen it |
| `humidity_modes` | `[dry]` | HVAC modes where the bar shows humidity instead of temperature |
| `humidity_toggle_modes` | `[auto]` | HVAC modes where a TEMP / HUMIDITY switch picks the bar's scale |
| `sensors` | none | Extra rows: `entity`, `name`, `attribute`, `unit`, `decimals`. Tap a row for its more-info |
| `faults` | none | Lamps: `entity`, `name`, `state` (default `on`), `hide_inactive` (default `true`). A lamp lights alert red and pulses while active |
| `toggle` | none | A pill in the header that toggles another entity: `entity`, `name` |
| `tap_action` | `more-info` | What tapping the title does: `more-info`, `navigate`, `url`, `toggle`, `perform-action`, `none` |
| `colors` | HA-LCARS | Override any colour by key: `heat`, `cool`, `heat_cool`, `auto`, `dry`, `fan_only`, `off`, `humidity`, `heating`, `cooling`, `idle`, `selected`, `frame`, `label`, `value`, `inactive`, `track`, `fault`, `now`, or a preset name. Values are any CSS colour or `var(--…)`. A selected button uses the colour given for its value (`heat`, a preset name, …), then `selected` |

## Colours

With HA-LCARS installed, the card uses its colour names, so it follows the theme you pick:

| Part | Variable |
|---|---|
| Frame, values | `--lcars-ui-primary` |
| Labels | `--lcars-ui-secondary` |
| Selected buttons (modes, presets, fan, the switches), as HA-LCARS colours the selected sidebar item | `--lcars-ui-tertiary`, with `--lcars-ui-tertiary-text` |
| Heat | `--lcars-orange` |
| Cool | `--lcars-blue` |
| Bar track, inactive buttons | `--lcars-ui-quaternary`, `--lcars-gray` |
| Faults | `--lcars-alert-red` |
| Font | `--lcars-font` |

## Development

`dist/ha-lcars-thermostat-card.js` is the whole card: no build step and no runtime dependencies. Tests use Node's built-in test runner (Node 22 or later):

```sh
npm ci
npm test
```

- `test/logic.test.mjs` covers the setpoint, scale and mode rules, which the card exports as plain functions.
- `test/render.test.mjs` builds the card in a simulated browser ([happy-dom](https://github.com/capricorn86/happy-dom)) with fake thermostats, and checks what it draws and which Home Assistant actions its buttons call.

Code style is checked with [ESLint](https://eslint.org) and [Prettier](https://prettier.io), and the card's types with [TypeScript](https://www.typescriptlang.org) (it reads the JavaScript and its JSDoc comments; nothing is compiled):

```sh
npm run lint          # ESLint
npm run format:check  # Prettier, without changing files
npm run format        # Prettier, fixing files in place
npm run typecheck     # TypeScript
```

Every push and pull request runs the tests, the lint, format and type checks, and the Marketplace validation. The tests and the Marketplace validation must pass before a pull request can merge into `main`.

### Screenshots

`scripts/screenshots.mjs` takes the screenshots in `docs/`: the real card in headless Chromium, with a fake thermostat and each screenshot's HA-LCARS theme (read from HA-LCARS's `lcars.yaml`). Playwright is not a dependency of the project, so install it first:

```sh
npm i --no-save playwright
npx playwright install chromium
node scripts/screenshots.mjs
```

To check that a change moves no pixels, take the screenshots with `--check` (which adds more states) before and after it, into two folders, and compare the files:

```sh
git show HEAD:dist/ha-lcars-thermostat-card.js > /tmp/card-before.js
node scripts/screenshots.mjs --check --card /tmp/card-before.js --out /tmp/before
node scripts/screenshots.mjs --check --out /tmp/after
cmp /tmp/before/layout-default.png /tmp/after/layout-default.png
```

`npm install` (or `npm ci`) removes a `--no-save` install, so install Playwright again afterwards.

### Releasing

1. Set the same version in `package.json` and in `VERSION` at the top of the card (a test checks they match).
2. Commit, then push a tag: `git tag v0.3.0 && git push origin v0.3.0`.
3. The release workflow runs the tests, checks the tag matches the version, and publishes a GitHub release with the card attached. The Marketplace offers the newest release as an update.

## License

MIT
