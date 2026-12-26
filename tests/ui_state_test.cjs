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

const tests = { reloadKeepsUnsavedFanEdit };
Promise.resolve(tests[process.argv[2]]()).catch(error => { console.error(error.message); process.exit(1); });
