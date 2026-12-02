'use strict';

/**
 * Extension VS Code « IBM i Reference Explorer ».
 *
 * La connexion appartient à Code for IBM i : l'extension réutilise son job SQL
 * (connection.runSQL), dans lequel les commandes CL passent par QSYS2.QCMDEXC,
 * donc un seul job et un seul QTEMP pour tout le scan. Aucun mot de passe n'est
 * manipulé ici.
 *
 * L'interface (ui/index.html, copiée dans media/) est la même que celle de
 * l'application web ; elle appelle l'extension par messages avec le même contrat
 * que l'API REST (/api/config, /api/scan, /api/fields…).
 */

const vscode = require('vscode');
const os = require('os');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const core = require('@ibmi-explorer/core');

const { appError, i18n } = core;

const CODE_FOR_IBMI_ID = 'halcyontechltd.code-for-ibmi';
const PREFS_KEY = 'ibmiExplorer.prefs';

let extContext = null;
let panel = null;
let panelReady = false;
let pendingLibraries = null;
let cache = null;
const enqueue = core.createQueue(); // un scan ou une lecture de structure à la fois (QTEMP partagé)

/* ------------------------------------------------------------------ */
/* Code for IBM i                                                      */
/* ------------------------------------------------------------------ */

let codeForIBMi = null;

async function getCodeForIBMi() {
  if (codeForIBMi) return codeForIBMi;
  const ext = vscode.extensions.getExtension(CODE_FOR_IBMI_ID);
  if (!ext) throw appError('NOT_CONNECTED', 'err.noCodeForIBMi', null, 400);
  codeForIBMi = ext.isActive ? ext.exports : await ext.activate();
  return codeForIBMi;
}

function currentConnection() {
  return codeForIBMi && codeForIBMi.instance ? codeForIBMi.instance.getConnection() : undefined;
}

function connectionInfo() {
  const c = currentConnection();
  if (!c) return { connected: false, host: '', user: '' };
  return {
    connected: true,
    host: String(c.currentHost || c.currentConnectionName || ''),
    user: String(c.currentUser || '').toUpperCase()
  };
}

function requireConnection() {
  const c = currentConnection();
  if (!c) {
    throw appError('NOT_CONNECTED', 'err.notConnected', null, 400);
  }
  return c;
}

/**
 * Driver pour core.IbmiConnection : toutes les instructions passent par le job SQL
 * de Code for IBM i. Les instructions sont transmises dans un tableau pour que
 * runSQL ne les découpe pas sur « ; ».
 */
function codeForIBMiDriver(connection) {
  const run = (sql, params) =>
    connection.runSQL([sql], params && params.length ? { bindings: params } : {});
  return { query: run, update: run, close() {} };
}

/** Exécute fn(conn) dans la file d'attente, sur la connexion Code for IBM i courante. */
function runOnConnection(fn) {
  return enqueue(async () => {
    const connection = requireConnection();
    return fn(new core.IbmiConnection(codeForIBMiDriver(connection)));
  });
}

function defaultLibraries() {
  const prefs = extContext.globalState.get(PREFS_KEY) || {};
  if (Array.isArray(prefs.libraries) && prefs.libraries.length) return prefs.libraries;
  const c = currentConnection();
  const curlib = c && typeof c.getConfig === 'function' ? (c.getConfig() || {}).currentLibrary : '';
  return curlib && core.isIbmiName(curlib) ? [String(curlib).toUpperCase()] : [];
}

function uiConfig() {
  return {
    mode: 'vscode',
    language: i18n.getLanguage(),
    mock: false,
    passwordless: true,
    canOpenSource: true,
    secure: false,
    hasEnvPassword: false,
    libraries: defaultLibraries(),
    pendingScan: !!pendingLibraries,
    ...connectionInfo()
  };
}

/* ------------------------------------------------------------------ */
/* API (même contrat que web/server.js)                                */
/* ------------------------------------------------------------------ */

const handlers = {
  '/api/config': async () => uiConfig(),

  '/api/session': async () => {
    requireConnection();
    const info = connectionInfo();
    return { sessionId: 'code-for-ibmi', host: info.host, user: info.user, secure: false, mock: false };
  },

  '/api/logout': async () => ({ ok: true }),

  '/api/scan': async (b) => {
    const libraries = core.libraryList(b.libraries);
    requireConnection();
    const { host } = connectionInfo();
    return core.scan({
      run: runOnConnection,
      host,
      libraries,
      forceRefresh: b.forceRefresh === true,
      cache
    });
  },

  '/api/fields': async (b) => {
    const file = core.ibmiName(b.file, 'label.file');
    const libraries = b.libraries ? core.libraryList(b.libraries) : [];
    const library = b.library && core.isIbmiName(b.library) ? core.ibmiName(b.library) : '';
    if (!library && libraries.length === 0) throw appError('BAD_REQUEST', 'err.unknownFileLibrary');
    return runOnConnection((conn) =>
      core.describeFile(conn, { library, file, objAttribute: b.objAttribute, libraries })
    );
  },

  '/api/modules': async (b) => runOnConnection((conn) =>
    core.listBoundModules(conn, { library: b.library, program: b.program, objectType: b.objectType })),

  '/api/openSource': async (b) => {
    if (b.streamFile) {
      // Source dans l'IFS (module ILE compilé depuis un fichier)
      const stmf = core.streamFilePath(b.streamFile);
      requireConnection();
      const opened = await vscode.commands.executeCommand('code-for-ibmi.openEditable', stmf);
      if (opened === false) {
        throw appError('IBMI_ERROR', 'err.openStmf', { path: stmf });
      }
      return { opened: true, path: stmf };
    }
    const member = await runOnConnection((conn) => core.resolveSourceMember(conn, {
      library: b.library, file: b.file, member: b.member, fallbackType: b.objAttribute
    }));
    const opened = await vscode.commands.executeCommand('code-for-ibmi.openEditable', member.path);
    if (opened === false) {
      throw appError('IBMI_ERROR', 'err.openMember', { path: `${member.library}/${member.file}(${member.member})` });
    }
    return { opened: true, path: member.path };
  },

  '/api/saveFile': async (b) => {
    const filename = path.basename(String(b.filename || 'export.json')).replace(/[^\w.-]/g, '_');
    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(path.join(os.homedir(), filename)),
      filters: { JSON: ['json'] }
    });
    if (!target) return { saved: false };
    await vscode.workspace.fs.writeFile(target, Buffer.from(String(b.content || ''), 'utf8'));
    return { saved: true };
  },

  '/api/clipboard': async (b) => {
    const text = String(b.text == null ? '' : b.text);
    if (text.length > 1000000) throw appError('BAD_REQUEST', 'err.clipboardTooLong');
    await vscode.env.clipboard.writeText(text);
    return { copied: true };
  },

  '/api/prefs': async (b) => {
    const prefs = { ...(b || {}) };
    delete prefs.password;
    await extContext.globalState.update(PREFS_KEY, prefs);
    return { ok: true };
  }
};

async function handleRequest(msg) {
  const handler = handlers[msg.path];
  try {
    if (!handler) throw appError('NOT_FOUND', 'err.unknownRoute', { path: String(msg.path).slice(0, 100) }, 404);
    await getCodeForIBMi();
    const data = await handler(msg.body || {});
    post({ type: 'response', id: msg.id, ok: true, data });
  } catch (err) {
    post({ type: 'response', id: msg.id, ok: false, ...core.errorBody(core.toAppError(err)) });
  }
}

/* ------------------------------------------------------------------ */
/* Panneau                                                             */
/* ------------------------------------------------------------------ */

function post(message) {
  if (panel) panel.webview.postMessage(message);
}

function pushConfig() {
  if (panel && panelReady) post({ type: 'event', name: 'config', config: uiConfig() });
}

function flushPendingScan() {
  if (panel && panelReady && pendingLibraries) {
    post({ type: 'event', name: 'scanLibraries', libraries: pendingLibraries });
    pendingLibraries = null;
  }
}

function buildHtml(webview) {
  const nonce = crypto.randomBytes(16).toString('base64');
  const prefs = extContext.globalState.get(PREFS_KEY) || {};
  let html = fs.readFileSync(path.join(extContext.extensionPath, 'media', 'index.html'), 'utf8');
  const csp = [
    "default-src 'none'",
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}'`,
    `img-src ${webview.cspSource} data:`,
    `font-src ${webview.cspSource}`
  ].join('; ');
  html = html.replace('<head>', `<head>\n<meta http-equiv="Content-Security-Policy" content="${csp}">`);
  const initial = JSON.stringify(prefs).replace(/</g, '\\u003c');
  const lang = JSON.stringify(i18n.getLanguage());
  // Chaque <script> de la page (dictionnaire de traductions, application) porte le nonce
  html = html.replace(/<script>/g, () => `<script nonce="${nonce}">`);
  // Préférences et langue de VS Code, définies avant tout autre script
  html = html.replace(`<script nonce="${nonce}">`, () =>
    `<script nonce="${nonce}">window.IBMI_INITIAL_PREFS = ${initial}; window.IBMI_LANG = ${lang};</script>\n<script nonce="${nonce}">`);
  return html;
}

async function showPanel() {
  await getCodeForIBMi();
  if (panel) {
    panel.reveal();
    pushConfig();
    flushPendingScan();
    return;
  }
  panelReady = false;
  panel = vscode.window.createWebviewPanel('ibmiReferenceExplorer', 'IBM i Reference Explorer',
    vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.file(path.join(extContext.extensionPath, 'media'))]
    });
  panel.iconPath = new vscode.ThemeIcon('type-hierarchy');
  panel.webview.html = buildHtml(panel.webview);
  panel.webview.onDidReceiveMessage((msg) => {
    if (!msg) return;
    if (msg.type === 'ready') {
      panelReady = true;
      pushConfig();
      flushPendingScan();
    } else if (msg.type === 'request') {
      handleRequest(msg);
    }
  }, null, extContext.subscriptions);
  panel.onDidChangeViewState(() => { if (panel && panel.visible) pushConfig(); }, null, extContext.subscriptions);
  panel.onDidDispose(() => { panel = null; panelReady = false; }, null, extContext.subscriptions);
}

/* ------------------------------------------------------------------ */
/* Activation                                                          */
/* ------------------------------------------------------------------ */

/** Bibliothèque(s) d'un ou plusieurs nœuds des vues Code for IBM i (navigateur d'objets, liste de bibliothèques). */
function librariesFromNodes(node, selected) {
  const nodes = Array.isArray(selected) && selected.length ? selected : [node];
  const out = [];
  for (const n of nodes) {
    const name = n && (n.library || (n.object && n.object.type === '*LIB' ? n.object.name : ''));
    if (name && core.isIbmiName(name)) {
      const v = String(name).trim().toUpperCase();
      if (!out.includes(v)) out.push(v);
    }
  }
  return out;
}

function activate(context) {
  extContext = context;
  // Langue de l'interface et des messages : celle de VS Code (français, sinon anglais)
  i18n.setLanguage(vscode.env.language);
  cache = core.createFileCache(path.join(context.globalStorageUri.fsPath, 'cache'));

  context.subscriptions.push(
    vscode.commands.registerCommand('ibmiExplorer.open', () =>
      showPanel().catch(err => vscode.window.showErrorMessage(core.toAppError(err).message))),

    vscode.commands.registerCommand('ibmiExplorer.scanLibrary', async (node, selected) => {
      const libraries = librariesFromNodes(node, selected);
      if (!libraries.length) {
        vscode.window.showWarningMessage(i18n.t('vscode.selectLibrary'));
        return;
      }
      pendingLibraries = libraries;
      try {
        await showPanel();
      } catch (err) {
        vscode.window.showErrorMessage(core.toAppError(err).message);
      }
    })
  );

  // Suivre les connexions / déconnexions de Code for IBM i
  getCodeForIBMi().then((api) => {
    if (api && api.instance && typeof api.instance.subscribe === 'function') {
      api.instance.subscribe(context, 'connected', 'IBM i Reference Explorer : connexion', pushConfig);
      api.instance.subscribe(context, 'disconnected', 'IBM i Reference Explorer : déconnexion', pushConfig);
    }
  }).catch(() => { /* Code for IBM i absent : signalé à l'ouverture du panneau */ });
}

function deactivate() {}

module.exports = { activate, deactivate, librariesFromNodes, codeForIBMiDriver };
