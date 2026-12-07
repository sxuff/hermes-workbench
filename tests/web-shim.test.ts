import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SHIM_PATH = new URL('../desktop-web/hermes-web-shim.js', import.meta.url);
const SHIM_SOURCE = fs.readFileSync(SHIM_PATH, 'utf8');

function loadShim() {
  const storage = new Map<string, string>();
  const parentWin = {
    __HERMES_SESSION_TOKEN__: 'test-token',
    __HERMES_PLUGIN_SDK__: {
      buildWsUrl: async (path: string) => `ws://127.0.0.1:9119${path}`,
      authedFetch: async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ profiles: [{ name: 'default' }] }),
      }),
    },
  };
  const win: Record<string, any> = {
    parent: parentWin,
    location: { origin: 'http://127.0.0.1:9119', host: '127.0.0.1:9119', search: '?profile=default' },
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, String(v)),
    },
    navigator: { platform: 'MacIntel' },
    open: () => null,
  };
  const context = vm.createContext({
    window: win,
    location: win.location,
    localStorage: win.localStorage,
    navigator: win.navigator,
    URLSearchParams,
    console,
    Set,
    Map,
    Promise,
    Proxy,
    Array,
    Number,
    String,
    Date,
    Error,
    JSON,
  });
  vm.runInContext(SHIM_SOURCE, context);
  return win;
}

test('web shim exposes null/undefined for absent optional v0.23+ host properties', () => {
  const win = loadShim();
  const bridge = win.hermesDesktop;

  // Regression for "(e ?? ``).trim is not a function" in themes/backend-sync.ts
  assert.equal(bridge.localSkin, null);
  const localSkin = bridge.localSkin?.skin ?? null;
  assert.equal((localSkin?.name ?? '').trim(), '');

  // Optional native-only members must not resolve to truthy callable Proxy stubs
  assert.equal(bridge.uiPreferences, undefined);
  assert.equal(bridge.connections, undefined);
  assert.equal(bridge.desktopPluginsRoot, undefined);
  assert.equal(bridge.git, undefined);
  assert.equal(bridge.windowControls.custom, false);
  assert.equal(bridge.hud.nativeDrag, false);
});

test('web shim matches v0.23+ bridge shapes while keeping fallback stubs for unknown methods', async () => {
  const win = loadShim();
  const bridge = win.hermesDesktop;

  const routes = await bridge.getProfileRoutes(['default']);
  assert.equal(Array.isArray(routes), true);
  assert.equal(routes.length, 0);
  const roster = await bridge.getAgentRoster();
  assert.equal(roster.primaryConnectionId, 'local');
  assert.equal(Array.isArray(roster.agents), true);
  assert.equal(roster.agents[0].handle, 'hermes');

  const zoom = await bridge.zoom.get();
  assert.equal(zoom.level, 0);
  assert.equal(zoom.percent, 100);
  assert.equal(bridge.zoom.factor(), 1);
  assert.equal(typeof bridge.zoom.onChanged(() => {}), 'function');

  const maxData = await bridge.dataUrlReadMax.get();
  assert.equal(maxData.defaultMaxMb, 16);
  assert.equal(maxData.maxBytes, 16 * 1024 * 1024);

  const dir = await bridge.settings.getDefaultProjectDir();
  assert.equal(dir.dir, null);

  // Unknown namespace methods still fall back to async stubs and record in __hermesWebShimMissing
  assert.equal(await bridge.someFutureNamespace.doThing(), undefined);
  assert.equal(win.__hermesWebShimMissing.has('someFutureNamespace.doThing'), true);
});
