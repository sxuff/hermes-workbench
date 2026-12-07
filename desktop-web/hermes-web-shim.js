// Browser stand-in for the Hermes desktop app's Electron bridge (`window.hermesDesktop`).
// The desktop renderer runs in a same-origin iframe inside the dashboard; auth, REST and
// the gateway socket are delegated to the parent dashboard's plugin SDK, which handles both
// loopback-token and OAuth-gated dashboards. Electron-only features become safe no-ops.
// Members not listed below resolve to harmless stubs; `window.__hermesWebShimMissing` lists
// the non-subscription ones that were called, for debugging.
(function () {
  'use strict';
  var parentWin = window.parent !== window ? window.parent : null;
  var sdk = parentWin && parentWin.__HERMES_PLUGIN_SDK__;
  var params = new URLSearchParams(location.search);
  var profile = params.get('profile') || 'default';
  var missing = new Set();
  window.__hermesWebShimMissing = missing;
  if (!sdk) console.error('[hermes-web] No dashboard SDK in the parent frame; open this through /workbench.');

  var origin = location.origin;
  var noop = function () {};
  var asyncNoop = function () { return Promise.resolve(undefined); };
  var unsubscribe = function () { return noop; };
  var unsupported = function (what) { return function () { return Promise.resolve({ ok: false, error: what + ' is not available in the browser' }); }; };

  function withProfile(path, p) {
    if (!p || p === 'default') return path;
    return path + (path.indexOf('?') < 0 ? '?' : '&') + 'profile=' + encodeURIComponent(p);
  }

  async function wsUrl(p) {
    var target = p && p !== 'default' ? withProfile('/api/ws', p) : '/api/ws';
    return await sdk.buildWsUrl(target);
  }

  function connection(p) {
    var activeProfile = p || profile;
    return wsUrl(activeProfile).then(function (url) {
      var token = parentWin && parentWin.__HERMES_SESSION_TOKEN__ || '';
      return {
        // 'remote': the browser cannot touch the backend's disk, which is exactly the desktop's
        // remote-gateway model: attachments upload bytes, file trees and git go through REST.
        baseUrl: origin, token: token, wsUrl: url, mode: 'remote', remoteKind: 'url', remoteHost: location.host,
        authMode: 'token',
        isFullscreen: false, nativeOverlayWidth: 0, logs: [], source: 'local',
        profile: activeProfile, connectionId: 'local', windowButtonPosition: null,
      };
    });
  }

  // Mirrors electron/api-transport fetchJson: parsed JSON, or an Error "status: detail" with statusCode.
  async function api(request) {
    var req = request || {};
    var init = { method: req.method || 'GET', headers: {} };
    if (req.upload) {
      var form = new FormData();
      form.append('file', new Blob([req.upload.bytes], { type: req.upload.contentType || 'application/octet-stream' }), req.upload.filename);
      init.body = form;
    } else if (req.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(req.body);
    }
    var res = await sdk.authedFetch(withProfile(req.path, req.profile), init);
    var text = await res.text();
    if (!res.ok) {
      var error = new Error(res.status + ': ' + text.slice(0, 2000));
      error.statusCode = res.status;
      throw error;
    }
    if (!text) return null;
    try { return JSON.parse(text); } catch (e) { return text; }
  }

  function dataUrlOf(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(reader.error); };
      reader.readAsDataURL(blob);
    });
  }

  // Virtual files: the desktop attaches by path (Electron writes pastes/drops to disk). Here the
  // bytes stay in memory under an opaque path; remote mode then uploads them via image/file.attach.
  var files = new Map();
  var fileSeq = 0;
  function keep(blob, name) {
    var safe = String(name || 'file').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120) || 'file';
    var path = '/hermes-web/' + (++fileSeq) + '-' + Date.now().toString(36) + '/' + safe;
    files.set(path, blob);
    return path;
  }
  function readKept(path) {
    var blob = files.get(path);
    return blob ? dataUrlOf(blob) : Promise.resolve(null);
  }
  function pickFiles(options) {
    return new Promise(function (resolve) {
      var input = document.createElement('input');
      input.type = 'file';
      input.multiple = !(options && options.multiple === false);
      var exts = [];
      ((options && options.filters) || []).forEach(function (f) { (f.extensions || []).forEach(function (e) { if (e !== '*') exts.push('.' + e); }); });
      if (exts.length) input.accept = exts.join(',');
      input.style.display = 'none';
      input.onchange = function () { var picked = Array.from(input.files || []).map(function (f) { return keep(f, f.name); }); input.remove(); resolve(picked); };
      input.addEventListener('cancel', function () { input.remove(); resolve([]); });
      document.body.appendChild(input);
      input.click();
    });
  }
  var EXT_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp' };

  var store = {
    get: function (key, fallback) { try { var v = localStorage.getItem('hermes-web:' + key); return v == null ? fallback : JSON.parse(v); } catch (e) { return fallback; } },
    set: function (key, value) { try { localStorage.setItem('hermes-web:' + key, JSON.stringify(value)); } catch (e) {} },
  };

  var maxDataUrlMb = 16;

  var bridge = {
    glassSupported: false, translucencySupported: false, localModelsEnabled: false,
    guestOnboardingEnabled: false, skipIntro: true, assumeFreshInstall: false,
    localSkin: null,

    // Optional native/host capabilities intentionally absent in the browser shim.
    // Listed explicitly so the fallback Proxy returns undefined instead of a truthy stub function.
    uiPreferences: undefined,
    connections: undefined,
    desktopPluginsRoot: undefined,
    agentPluginsRoot: undefined,
    reconcileDesktopPlugins: undefined,
    reconcileDesktopPluginsReport: undefined,
    logsRoot: undefined,
    pluginFiles: undefined,
    git: undefined,
    screenshot: undefined,
    hudModifier: undefined,
    quickEntry: undefined,
    freeTierChallenge: undefined,
    mcpOauth: undefined,
    minimizeToTray: undefined,
    windowRelay: undefined,
    preparedSubmissions: undefined,
    desktopMetrics: undefined,
    probePluginRepo: undefined,
    installDesktopPlugin: undefined,
    removeDesktopPlugin: undefined,
    readWindowBelow: undefined,
    notifySupported: undefined,
    claimStartupLatency: undefined,
    getMachineProfile: undefined,
    relaunchApp: undefined,
    getPluginWsUrl: undefined,
    getAudioWsUrl: undefined,
    getEmbedHostOrigin: undefined,
    refreshServedProfile: undefined,
    probeLocalBackend: undefined,
    recycleBackend: undefined,
    capturePreview: undefined,
    stageFileForAttach: undefined,
    getStagedFileForAttach: undefined,
    getStagedFileDisplayName: undefined,
    watchDirectory: undefined,
    setProfileBackend: undefined,
    confirmSetProfileBackend: undefined,
    clearProfileBackend: undefined,
    confirmClearProfileBackend: undefined,
    getSecretStorageEncryption: undefined,
    setSecretStorageEncryption: undefined,
    contextMenuEdit: undefined,
    contextMenuCopyImage: undefined,
    contextMenuSpellcheck: undefined,
    contextMenuGuestAddWord: undefined,
    spellcheckDictionary: undefined,
    reachPreviewUrl: undefined,
    syncPreviewSignins: undefined,
    migratePreviewSigninsForProfile: undefined,
    dropPreviewSigninsForProfile: undefined,
    scheduleStreamWorkWake: undefined,
    saveGatewayFile: undefined,
    getGatewayFileStreamUrl: undefined,
    selectSavePath: undefined,
    saveTextFileAs: undefined,
    gitRoot: undefined,
    revealPath: undefined,
    openDir: undefined,
    renamePath: undefined,
    writeTextFile: undefined,
    trashPath: undefined,

    dataUrlReadMax: {
      get: function () { return Promise.resolve({ defaultMaxMb: 16, maxBytes: maxDataUrlMb * 1024 * 1024, maxMb: maxDataUrlMb }); },
      set: function (mb) { maxDataUrlMb = Number(mb) > 0 ? Number(mb) : 16; return Promise.resolve({ defaultMaxMb: 16, maxBytes: maxDataUrlMb * 1024 * 1024, maxMb: maxDataUrlMb }); },
    },

    windowControls: { custom: false, minimize: noop, toggleMaximize: noop, close: noop },
    getOnBattery: function () { return Promise.resolve(false); },
    onBatteryChanged: unsubscribe,
    reportRendererError: noop,
    logLine: noop,
    getRecentLogs: function () { return Promise.resolve({ lines: [], path: '' }); },
    revealLogs: function () { return Promise.resolve({ ok: false, path: '', error: 'Native log reveal is unavailable in the browser' }); },
    getSyncStatus: function () { return Promise.resolve(null); },
    getRemoteDisplayReason: function () { return Promise.resolve('Hermes Workbench uses this dashboard as its backend'); },

    getConnection: function (p) { return connection(p); },
    getConnectionFor: function (payload) { return connection(payload && payload.profile); },
    getGatewayWsUrl: function (p) { return wsUrl(p || profile).then(function (url) { return { ok: true, wsUrl: url }; }, function (e) { return { ok: false, error: String(e && e.message || e) }; }); },
    getGatewayWsUrlFor: function (payload) { return bridge.getGatewayWsUrl(payload && payload.profile); },
    revalidateConnection: function () { return Promise.resolve({ ok: true, rebuilt: false }); },
    touchBackend: asyncNoop,
    getProfileRoutes: function () { return Promise.resolve([]); },
    getPoolLimits: function () { return Promise.resolve({}); },
    setPoolLimits: asyncNoop,
    getAgentRoster: function () {
      return api({ path: '/api/profiles' }).then(function (result) {
        var list = (result && Array.isArray(result.profiles) ? result.profiles : [])
          .map(function (item) { return String((item && item.name) || '').trim(); })
          .filter(Boolean);
        var names = list.length ? Array.from(new Set(list)) : [profile];
        return {
          agents: names.map(function (p) {
            return {
              connectionId: 'local', connectionKind: 'local', connectionLabel: location.host,
              handle: p === 'default' && names.indexOf('hermes') < 0 ? 'hermes' : p,
              profile: p, targetProfile: p,
            };
          }),
          primaryConnectionId: 'local',
          sources: [{ connectionId: 'local', kind: 'local', label: location.host, reachable: true }],
        };
      }, function () {
        return {
          agents: [], primaryConnectionId: 'local',
          sources: [{ connectionId: 'local', kind: 'local', label: location.host, reachable: true }],
        };
      });
    },
    getBootProgress: function () {
      return Promise.resolve({
        error: null, fakeMode: false, message: 'Hermes Workbench is ready',
        phase: 'runtime.ready', progress: 100, running: false, timestamp: Date.now(),
      });
    },
    getBootstrapState: function () {
      return Promise.resolve({
        active: false, bundled: false, completedAt: Date.now(), error: null,
        log: [], manifest: null, setupChoice: null, stages: {}, startedAt: null, unsupportedPlatform: null,
      });
    },
    continueBootstrapLocal: function () { return Promise.resolve({ ok: true }); },
    repairBootstrap: function () { return Promise.resolve({ ok: true }); },
    resetBootstrap: function () { return Promise.resolve({ ok: true }); },
    cancelBootstrap: function () { return Promise.resolve({ ok: true, cancelled: false }); },
    getConnectionConfig: function (p) {
      return Promise.resolve({
        cloudOrg: '', envOverride: false, mode: 'remote', profile: p || profile,
        remoteAuthMode: 'token', remoteOauthConnected: false, remoteTokenPlainText: false,
        remoteTokenPreview: null, remoteTokenSet: true, secureTokenStorage: false,
        remoteUrl: origin, sshHost: '', sshKeyPath: '', sshPort: null,
        sshRemoteHermesPath: '', sshRemoteProfile: '', sshUser: '',
      });
    },
    sshConfigHosts: function () { return Promise.resolve({ hosts: [] }); },
    sshResolveHost: function () { return Promise.resolve({ hostname: null, identityFile: null, port: null, user: null }); },
    probeConnectionConfig: function (remoteUrl) {
      return Promise.resolve({
        authMode: 'unknown', baseUrl: remoteUrl, error: 'Gateway reconfiguration is unavailable in the browser',
        providers: [], reachable: false, version: null,
      });
    },
    cloud: {
      status: function () { return Promise.resolve({ portalBaseUrl: '', signedIn: false }); },
      login: function () { return Promise.resolve({ ok: false, portalBaseUrl: '', signedIn: false }); },
      logout: function () { return Promise.resolve({ ok: true, portalBaseUrl: '', signedIn: false }); },
      discover: function () { return Promise.resolve({ agents: [] }); },
      agentSignIn: function (dashboardUrl) { return Promise.resolve({ baseUrl: dashboardUrl, connected: false }); },
    },
    profile: {
      get: function () { return Promise.resolve({ profile: profile }); },
      getDefault: function () { return Promise.resolve(null); },
      setDefault: function (route) { return Promise.resolve(route); },
      onDefaultChanged: unsubscribe,
      remember: function (name) { profile = (name && String(name).trim()) || 'default'; return Promise.resolve({ profile: name || null }); },
      set: function (name) { profile = (name && String(name).trim()) || 'default'; return Promise.resolve({ profile: name || null }); },
    },
    api: api,
    getVersion: function () {
      // Empty appVersion: the status bar hides the desktop-client version item instead of showing "vweb".
      return Promise.resolve({ appVersion: '', electronVersion: '', nodeVersion: '', platform: 'browser', hermesRoot: '' });
    },
    // In-app updates swap the Electron app; in the browser, update Hermes with `hermes update`.
    updates: {
      check: function () { return Promise.resolve({ supported: false, reason: 'browser-hosted', message: 'Update Hermes with `hermes update`.' }); },
      apply: function () { return Promise.resolve({ command: 'hermes update', manual: true, message: 'Update Hermes with `hermes update`.', ok: false }); },
      getBranch: function () { return Promise.resolve({ branch: '' }); },
      setBranch: function () { return Promise.resolve({ branch: '' }); },
      onProgress: unsubscribe,
    },
    updateHold: {
      quit: function () { return Promise.resolve({ ok: false }); },
      recheck: function () { return Promise.resolve({ ok: false }); },
      startAnyway: function () { return Promise.resolve({ ok: false }); },
    },
    themes: {
      fetchMarketplace: function (id) { return Promise.resolve({ displayName: id, extensionId: id, themes: [] }); },
      searchMarketplace: function () { return Promise.resolve([]); },
    },
    uninstall: {
      openAppsSettings: asyncNoop,
      run: function () { return Promise.resolve({ error: 'Run `hermes uninstall` on the server host', ok: false }); },
      summary: function () {
        return Promise.resolve({
          agent_installed: true, code_removal_allowed: false, gui_installed: true,
          hermes_home: '', native_removal_instructions: null, packaged_app_paths: [],
          platform: 'browser', source_built_artifacts: [], userdata_dir: '', userdata_exists: true,
        });
      },
    },
    presence: {
      get: function () { return Promise.resolve({ system: false, idleSeconds: null, locked: false, suspended: false, seq: 0, sampledAt: Date.now() }); },
      onChange: unsubscribe,
    },

    notify: function (payload) {
      try {
        if (!('Notification' in window)) return Promise.resolve(false);
        var show = function () { new Notification((payload && payload.title) || 'Hermes', { body: (payload && payload.body) || '' }); return true; };
        if (Notification.permission === 'granted') return Promise.resolve(show());
        return Notification.requestPermission().then(function (p) { return p === 'granted' ? show() : false; });
      } catch (e) { return Promise.resolve(false); }
    },
    openExternal: function (url) { window.open(url, '_blank', 'noopener,noreferrer'); return Promise.resolve(true); },
    writeClipboard: function (text) { return navigator.clipboard.writeText(String(text == null ? '' : text)).then(function () { return true; }, function () { return false; }); },
    readClipboard: function () { return navigator.clipboard.readText().catch(function () { return ''; }); },
    requestMicrophoneAccess: function () { return navigator.mediaDevices.getUserMedia({ audio: true }).then(function (s) { s.getTracks().forEach(function (t) { t.stop(); }); return true; }, function () { return false; }); },
    getPathForFile: function (file) { return file ? keep(file, file.name) : ''; },
    selectPaths: function (options) { return pickFiles(options); },
    readFileDataUrl: readKept,
    readFileDataUrlForAttach: readKept,
    readFileText: function (path) { var b = files.get(path); return b ? b.text() : Promise.resolve(null); },
    saveImageBuffer: function (data, ext, name) {
      var type = EXT_TYPES[String(ext || '').toLowerCase()] || 'image/png';
      return Promise.resolve(keep(new Blob([data], { type: type }), name || ('pasted' + (ext || '.png'))));
    },
    saveClipboardImage: function () {
      if (!navigator.clipboard || !navigator.clipboard.read) return Promise.resolve(null);
      return navigator.clipboard.read().then(function (items) {
        for (var i = 0; i < items.length; i++) {
          var type = items[i].types.find(function (t) { return t.indexOf('image/') === 0; });
          if (type) return items[i].getType(type).then(function (blob) { return keep(blob, 'clipboard.' + type.split('/')[1]); });
        }
        return null;
      }).catch(function () { return null; });
    },
    savePastedText: function (text) { return Promise.resolve(keep(new Blob([String(text)], { type: 'text/plain' }), 'pasted.txt')); },

    // Native OS windows and overlays have no browser equivalent here.
    openSessionWindow: unsupported('Separate windows'),
    openSessionInTerminal: unsupported('Opening a terminal'),
    openWindow: unsupported('Separate windows'),
    openBrowserWindow: unsupported('Browser pop-out'),
    onBrowserPopoutClosed: unsubscribe,
    claimAmbientCue: function () { return Promise.resolve(true); },
    setActiveWork: noop, setTitleBarTheme: noop, setNativeTheme: noop, setTranslucency: noop,
    setKeepAwake: asyncNoop, setPreviewShortcutActive: noop, setF12ShortcutActive: noop,
    setDisableF12: noop, setActiveConnectionRoute: noop,
    signalDeepLinkReady: function () { return Promise.resolve({ ok: true }); },
    fetchLinkTitle: function () { return Promise.resolve(''); },
    resolveFavicon: function () { return Promise.resolve(''); },
    // Same shape as Electron's: the browser can't check the backend's disk, so the path passes through.
    sanitizeWorkspaceCwd: function (cwd) { return Promise.resolve({ cwd: typeof cwd === 'string' ? cwd.trim() : '', sanitized: false }); },
    readPluginSource: function () { return Promise.resolve(null); },
    normalizePreviewTarget: function () { return Promise.resolve(null); },
    watchPreviewFile: function (url) { return Promise.resolve({ id: 'browser:' + url, path: url }); },
    stopPreviewFileWatch: function () { return Promise.resolve(true); },
    findInPage: function () { return Promise.resolve({ count: 0 }); },
    stopFindInPage: asyncNoop,
    onFoundInPage: unsubscribe,

    settings: {
      get: function (key) { return Promise.resolve(store.get(key, undefined)); },
      set: function (key, value) { store.set(key, value); return Promise.resolve(true); },
      getDefaultProjectDir: function () {
        var dir = store.get('defaultProjectDir:' + profile, null);
        return Promise.resolve({ defaultLabel: 'Server workspace', dir: dir || null, resolvedCwd: '' });
      },
      pickDefaultProjectDir: function () { return Promise.resolve({ canceled: true, dir: null }); },
      setDefaultProjectDir: function (dir) {
        var clean = typeof dir === 'string' && dir.trim() ? dir.trim() : null;
        store.set('defaultProjectDir:' + profile, clean);
        return Promise.resolve({ dir: clean });
      },
    },
    zoom: {
      get: function () { return Promise.resolve({ level: 0, percent: 100 }); },
      factor: function () { return 1; },
      setPercent: noop,
      set: asyncNoop,
      onChanged: unsubscribe,
      onChange: unsubscribe,
    },
    wakeIndicator: { getState: function () { return Promise.resolve({}); }, setState: noop, onState: unsubscribe },
    petOverlay: {
      open: unsupported('Pet overlay'), close: asyncNoop, setBounds: noop, setIgnoreMouse: noop,
      setFocusable: noop, pushState: noop, control: noop, onState: unsubscribe, onControl: unsubscribe,
    },
    introReveal: { open: asyncNoop, close: asyncNoop, skip: noop, ready: noop, onSkip: unsubscribe },
    chatOnboarding: { grow: noop, soloBoot: noop, size: noop },
    hud: {
      nativeDrag: false, open: unsupported('HUD'), close: asyncNoop, setIgnoreMouse: noop,
      beginMove: noop, endMove: noop, moveBy: noop, setWorkspaceTransfer: noop, setBounds: noop,
      resetLayout: asyncNoop, setFrost: asyncNoop, setSession: noop,
      onGoto: unsubscribe, onChanged: unsubscribe, onCursor: unsubscribe, onGameOverlay: unsubscribe,
    },
  };

  // Anything else: functions resolve to undefined (the renderer treats that as "not available"),
  // `on*` subscriptions return an unsubscribe, namespaces recurse.
  function stub(path) {
    var subscription = /(^|\.)on[A-Z]/.test(path);
    var fn = function () {
      if (!subscription) missing.add(path);
      return subscription ? noop : Promise.resolve(undefined);
    };
    return new Proxy(fn, {
      get: function (_t, key) { return typeof key === 'string' ? stub(path + '.' + key) : undefined; },
    });
  }
  window.hermesDesktop = new Proxy(bridge, {
    get: function (target, key) {
      if (key in target) return target[key];
      if (typeof key !== 'string' || key === 'then') return undefined;
      return stub(key);
    },
  });
})();
