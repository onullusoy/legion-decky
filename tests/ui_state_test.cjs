// Runs the real TypeScript sources with Decky and React replaced by small stubs.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

for (const extension of ['.ts', '.tsx']) {
  require.extensions[extension] = (module, file) => module._compile(ts.transpileModule(
    fs.readFileSync(file, 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }
  ).outputText, file);
}

let stubs = {};
const load = Module._load;
Module._load = function (request, ...rest) {
  return request in stubs ? stubs[request] : load.call(this, request, ...rest);
};
const source = name => path.join(__dirname, '..', 'src', name);

function pagesReloadSettings() {
  let page;
  let requests = 0;
  let plugin;
  const element = (type, props) => ({ type, props });
  const component = { __esModule: true, default: () => null };
  stubs = {
    'react': { memo: value => value, useState: () => [page, () => {}], useRef: () => ({ current: null }),
      useEffect: effect => { effect(); }, useLayoutEffect: () => {} },
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'fragment' },
    'react-redux': { Provider: 'provider', useDispatch: () => () => {}, useSelector: () => false },
    '@decky/ui': { staticClasses: {} },
    '@decky/api': { definePlugin: factory => { plugin = factory; } },
    './backend/utils': { getSettings: () => { requests++; return Promise.resolve({}); } },
    './backend/currentGameIdListener': { currentGameIdListener: () => () => {} },
    './redux-modules/store': { store: { dispatch: () => {} } },
    './redux-modules/uiSlice': {},
    './redux-modules/extraActions': { setInitialState: value => value },
    '../assets/Icon.png': component
  };
  for (const name of ['PowerLedPanel', 'AcpiCallPanel', 'fan/FanPanel', 'ErrorBoundary', 'PowerLimitPanel',
    'TemperatureReadout', 'OtaUpdates', 'CommunityFeatures', 'ChargePanel', 'ControllerPanel', 'AutomationPanel']) {
    stubs[`./components/${name}`] = component;
  }
  require(source('index.tsx'));
  const app = plugin().content.type();
  const Content = app.props.children.type;
  // These pages show toggles taken from the saved settings.
  for (page of ['fan', 'lighting', 'power']) {
    requests = 0;
    Content();
    assert.strictEqual(requests, 1, `opening "${page}" did not reload settings`);
  }
}

async function reloadKeepsUnsavedFanEdit() {
  stubs = { '@decky/api': { call: () => Promise.resolve(true) } };
  const { configureStore } = require('@reduxjs/toolkit');
  const { fanSlice, saveFanSettingsMiddleware } = require(source('redux-modules/fanSlice.tsx'));
  const { setInitialState } = require(source('redux-modules/extraActions.tsx'));
  const store = configureStore({
    reducer: { fan: fanSlice.reducer, ui: (state = {}) => state },
    middleware: defaults => defaults().concat(saveFanSettingsMiddleware)
  });
  const saved = { fan: {}, supportsCustomFanCurves: true };
  store.dispatch(setInitialState(saved));
  store.dispatch(fanSlice.actions.selectQuickProfile('2'));
  // A page opening can deliver the old settings before the delayed save runs.
  store.dispatch(setInitialState(saved));
  assert.strictEqual(store.getState().fan.activeQuickProfile, '2', 'reload discarded the unsaved profile');
  assert.strictEqual(store.getState().fan.customFanCurvesEnabled, true);
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.strictEqual(store.getState().fan.saveBusy, false);
  store.dispatch(setInitialState(saved));
  assert.strictEqual(store.getState().fan.activeQuickProfile, '1', 'saved settings were not reloaded');
}

// A minimal renderer: real components and hooks-by-position, host elements kept as data.
function renderer(store) {
  const slots = new Map();
  let slot, index, effects, hosts;
  const next = initial => {
    if (!(index in slot)) slot[index] = initial();
    return slot[index++];
  };
  const useEffect = (effect, deps) => {
    const hook = next(() => ({}));
    if (hook.deps && deps && deps.every((value, i) => Object.is(value, hook.deps[i]))) return;
    hook.deps = deps;
    effects.push(() => { hook.cleanup?.(); hook.cleanup = effect(); });
  };
  const react = {
    memo: value => value, useEffect, useLayoutEffect: () => {},
    useRef: value => next(() => ({ current: value })),
    useState: initial => {
      const hook = next(() => ({ value: initial }));
      return [hook.value, value => { hook.value = typeof value === 'function' ? value(hook.value) : value; }];
    }
  };
  const element = (type, props, key) => ({ type, props, key });
  const walk = (node, at) => {
    if (Array.isArray(node)) return node.forEach((child, i) => walk(child, `${at}.${i}`));
    if (!node || typeof node !== 'object') return;
    if (typeof node.type !== 'function') {
      hosts.push(node);
      return walk(node.props.children, `${at}/${node.key ?? ''}`);
    }
    const path = `${at}/${node.type.name}:${node.key ?? ''}`;
    if (!slots.has(path)) slots.set(path, []);
    [slot, index] = [slots.get(path), 0];
    walk(node.type(node.props), path);
  };
  return {
    stubs: {
      react, 'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
      'react-redux': { Provider: 'Provider', useDispatch: () => store().dispatch, useSelector: select => select(store().getState()) }
    },
    async settle(root) {
      for (let pass = 0; pass < 6; pass++) {
        [effects, hosts] = [[], []];
        walk(root, '');
        effects.forEach(run => run());
        await new Promise(resolve => setImmediate(resolve));
      }
      return (type, label) => hosts.find(host => host.type === type && (host.props.label ?? host.props.children) === label)?.props;
    }
  };
}

async function nightModeRefreshesLightingPage() {
  const lights = { power: true, sleep: true, brightness: 80 };
  const color = { red: 100, green: 100, blue: 100 };
  let night = false;
  const nightStatus = () => ({ success: true, active: night, pending: false, available: true, verified: night, recoverable: night });
  const calls = {
    get_settings: () => ({ supportsPowerLed: true, powerLedEnabled: lights.power }),
    get_community_features: () => ({ sleep_led: { success: true, supported: true, enabled: lights.sleep },
      rgb: { success: true, supported: true, writable: true, brightness: lights.brightness, color }, diagnostics: {} }),
    get_night_mode_status: nightStatus,
    set_night_mode: enabled => {
      night = enabled;
      Object.assign(lights, { power: !enabled, sleep: !enabled, brightness: enabled ? 0 : 80 });
      return nightStatus();
    }
  };
  let store;
  let plugin;
  const view = renderer(() => store);
  const none = { __esModule: true, default: () => null };
  stubs = {
    ...view.stubs,
    '@decky/ui': { staticClasses: {}, ...Object.fromEntries(['ButtonItem', 'Field', 'Focusable', 'PanelSection',
      'PanelSectionRow', 'SliderField', 'ToggleField'].map(name => [name, name])) },
    '@decky/api': { definePlugin: factory => { plugin = factory; }, call: async (name, ...args) => calls[name](...args) },
    './backend/currentGameIdListener': { currentGameIdListener: () => () => {} },
    '../assets/Icon.png': none,
    './components/fan/FanPanel': none, './components/ControllerPanel': {}, './components/AcpiCallPanel': none,
    './components/PowerLimitPanel': none, './components/TemperatureReadout': none, './components/OtaUpdates': none,
    './components/ChargePanel': none,
    './components/ErrorBoundary': { __esModule: true, default: function Boundary({ children }) { return children; } }
  };
  require(source('index.tsx'));
  store = require(source('redux-modules/store.tsx')).store;
  const content = plugin().content.type().props.children;

  let find = await view.settle(content);
  find('ButtonItem', 'Lighting').onClick();
  find = await view.settle(content);
  const shown = () => [find('ToggleField', 'Enable Power Button LED').checked,
    find('ToggleField', 'Enable sleep LED').checked, find('SliderField', 'Brightness').value];
  assert.deepStrictEqual(shown(), [true, true, 80]);

  find('ToggleField', 'Night mode').onChange(true);
  find = await view.settle(content);
  assert.deepStrictEqual(shown(), [false, false, 0], 'toggles are stale after night mode was enabled');

  find('ToggleField', 'Night mode').onChange(false);
  find = await view.settle(content);
  assert.deepStrictEqual(shown(), [true, true, 80], 'toggles are stale after night mode was disabled');

  // A slider moved but not applied must survive the refresh.
  find('SliderField', 'Color hue').onChange(120);
  find = await view.settle(content);
  find('ToggleField', 'Night mode').onChange(true);
  find = await view.settle(content);
  assert.strictEqual(find('SliderField', 'Color hue').value, 120, 'refresh discarded the unsaved color');
  assert.deepStrictEqual(shown(), [false, false, 0]);
}

const tests = { nightModeRefreshesLightingPage, pagesReloadSettings, reloadKeepsUnsavedFanEdit };
Promise.resolve(tests[process.argv[2]]()).catch(error => { console.error(error.message); process.exit(1); });
