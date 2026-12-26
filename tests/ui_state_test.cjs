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

const tests = { pagesReloadSettings, reloadKeepsUnsavedFanEdit };
Promise.resolve(tests[process.argv[2]]()).catch(error => { console.error(error.message); process.exit(1); });
