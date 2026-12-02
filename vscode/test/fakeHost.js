'use strict';

/**
 * Faux environnement VS Code + Code for IBM i, pour tester l'extension sans VS Code
 * ni IBM i : la connexion Code for IBM i est simulée par le jeu de données de core/mockClient.
 *
 *   const host = createFakeHost();
 *   const ext = host.loadExtension();   // charge src/extension.js avec ce faux « vscode »
 *   ext.activate(host.context);
 */

const Module = require('module');
const path = require('path');
const os = require('os');
const fs = require('fs');
const core = require('@ibmi-explorer/core');

function createFakeHost({ storageDir, language = 'fr' } = {}) {
  const commands = new Map();
  const subscribers = { connected: [], disconnected: [] };
  const log = [];
  const panels = [];
  const globalState = new Map();
  const dir = storageDir || fs.mkdtempSync(path.join(os.tmpdir(), 'ibmi-explorer-test-'));

  /* --- Fausse connexion Code for IBM i (job SQL simulé) --- */
  async function makeConnection() {
    const driver = await core.mock.connect({ host: 'mock.local', password: 'x' });
    return {
      currentHost: 'mock.local',
      currentUser: 'demo',
      currentConnectionName: 'Mock',
      getConfig: () => ({ currentLibrary: 'APPPGM', libraryList: ['APPDTA'] }),
      // Même signature que IBMi.runSQL de Code for IBM i 3.x
      async runSQL(statements, options = {}) {
        const list = Array.isArray(statements) ? statements : statements.split(';').filter(s => s.trim());
        const rows = [];
        for (const sql of list) {
          log.push({ sql: sql.trim().replace(/\s+/g, ' '), bindings: options.bindings });
          if (/QCMDEXC/i.test(sql)) await driver.update(sql);
          else rows.push(...await driver.query(sql, options.bindings || []));
        }
        return rows;
      }
    };
  }

  const instance = {
    connection: undefined,
    getConnection() { return this.connection; },
    subscribe(_ctx, event, _name, fn) { (subscribers[event] = subscribers[event] || []).push(fn); }
  };

  async function connect() {
    instance.connection = await makeConnection();
    subscribers.connected.forEach(fn => fn());
  }
  function disconnect() {
    instance.connection = undefined;
    subscribers.disconnected.forEach(fn => fn());
  }

  commands.set('code-for-ibmi.openEditable', async (p) => {
    log.push({ openEditable: p });
    return true;
  });

  /* --- Faux module « vscode » --- */
  class Uri {
    constructor(fsPath) { this.fsPath = fsPath; this.scheme = 'file'; }
    static file(p) { return new Uri(p); }
  }

  function createWebviewPanel(viewType, title) {
    const listeners = { message: [], dispose: [], state: [] };
    const sent = [];
    const panel = {
      viewType, title, visible: true, iconPath: null,
      sent,
      webview: {
        html: '',
        cspSource: 'vscode-webview://fake',
        postMessage(m) { sent.push(m); (panel.onPost || (() => {}))(m); return Promise.resolve(true); },
        onDidReceiveMessage(fn) { listeners.message.push(fn); return { dispose() {} }; }
      },
      reveal() {},
      onDidChangeViewState(fn) { listeners.state.push(fn); return { dispose() {} }; },
      onDidDispose(fn) { listeners.dispose.push(fn); return { dispose() {} }; },
      /** Simule un message envoyé par la page. */
      receive(m) { listeners.message.forEach(fn => fn(m)); },
      dispose() { listeners.dispose.forEach(fn => fn()); }
    };
    panels.push(panel);
    return panel;
  }

  const vscode = {
    Uri,
    ViewColumn: { Active: -1, One: 1 },
    ThemeIcon: class { constructor(id) { this.id = id; } },
    extensions: {
      getExtension(id) {
        if (id !== 'halcyontechltd.code-for-ibmi') return undefined;
        return { isActive: true, exports: { instance } };
      }
    },
    commands: {
      registerCommand(id, fn) { commands.set(id, fn); return { dispose() {} }; },
      executeCommand(id, ...args) {
        const fn = commands.get(id);
        if (!fn) return Promise.reject(new Error('Commande inconnue : ' + id));
        return Promise.resolve(fn(...args));
      }
    },
    window: {
      createWebviewPanel,
      showErrorMessage(m) { log.push({ error: m }); },
      showWarningMessage(m) { log.push({ warning: m }); },
      showInformationMessage(m) { log.push({ info: m }); },
      async showSaveDialog(opts) { return Uri.file(path.join(dir, path.basename(opts.defaultUri.fsPath))); }
    },
    workspace: {
      fs: { async writeFile(uri, data) { fs.writeFileSync(uri.fsPath, data); } }
    },
    env: {
      language,
      clipboard: { async writeText(t) { log.push({ clipboard: t }); } }
    }
  };

  const context = {
    subscriptions: [],
    extensionPath: path.join(__dirname, '..'),
    globalStorageUri: Uri.file(dir),
    globalState: {
      get(k) { return globalState.get(k); },
      update(k, v) { globalState.set(k, v); return Promise.resolve(); }
    }
  };

  /** Charge src/extension.js en lui fournissant ce faux module « vscode ». */
  function loadExtension() {
    const entry = require.resolve('../src/extension.js');
    delete require.cache[entry];
    const original = Module._load;
    Module._load = function (request, ...rest) {
      if (request === 'vscode') return vscode;
      return original.call(this, request, ...rest);
    };
    try {
      return require(entry);
    } finally {
      Module._load = original;
    }
  }

  return { vscode, context, commands, instance, connect, disconnect, panels, log, storageDir: dir, loadExtension };
}

module.exports = { createFakeHost };
