'use strict';

/**
 * Banc d'essai : affiche le panneau de l'extension dans un navigateur, sans VS Code ni IBM i.
 * L'extension tourne avec un faux VS Code et un faux Code for IBM i (jeu de données simulé).
 *
 *   npm run vscode:harness   →   http://127.0.0.1:3998   (VSCODE_LANG=en : VS Code en anglais)
 *
 * Boutons du bandeau : connecter / déconnecter le faux Code for IBM i, simuler le menu
 * contextuel « Explorer les références » sur une bibliothèque.
 */

const http = require('http');
const { createFakeHost } = require('./fakeHost');

const PORT = Number(process.env.PORT) || 3998;
// Langue simulée de VS Code : VSCODE_LANG=en npm run vscode:harness
const host = createFakeHost({ language: process.env.VSCODE_LANG || 'fr' });
const ext = host.loadExtension();
ext.activate(host.context);

const clients = new Set();
let panel = null;

async function ensurePanel() {
  if (!panel) {
    await host.vscode.commands.executeCommand('ibmiExplorer.open');
    panel = host.panels[host.panels.length - 1];
    panel.onPost = (m) => {
      for (const res of clients) res.write(`data: ${JSON.stringify(m)}\n\n`);
    };
  }
  return panel;
}

const BRIDGE = `
  (function () {
    const es = new EventSource('/events');
    // N'envoyer qu'une fois le flux d'événements ouvert, sinon la réponse serait perdue
    const opened = new Promise((resolve) => { es.onopen = resolve; });
    es.onmessage = (ev) => window.dispatchEvent(new MessageEvent('message', { data: JSON.parse(ev.data) }));
    window.acquireVsCodeApi = () => ({
      postMessage: (m) => opened.then(() => fetch('/post', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m) })),
      getState: () => null,
      setState: () => {}
    });
  })();`;

const BAR = `
<div style="position:fixed;bottom:0;left:0;right:0;z-index:999;background:#1e293b;color:#e2e8f0;font:12px system-ui;padding:6px 10px;display:flex;gap:8px;align-items:center">
  <b>Banc d'essai de l'extension</b> · faux Code for IBM i :
  <button data-h="connect">Connecter</button>
  <button data-h="disconnect">Déconnecter</button>
  <button data-h="scanLibrary?lib=APPDTA">Menu « Explorer les références » sur APPDTA</button>
  <span id="harnessLog" style="margin-left:auto;opacity:.8"></span>
</div>`;

function harnessScript(nonce) {
  return `<script nonce="${nonce}">
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-h]');
    if (!b) return;
    const r = await fetch('/harness/' + b.dataset.h, { method: 'POST' }).then(r => r.json());
    document.getElementById('harnessLog').textContent = r.message || '';
  });
  setInterval(async () => {
    const r = await fetch('/harness/log').then(r => r.json());
    if (r.message) document.getElementById('harnessLog').textContent = r.message;
  }, 1000);
</script>`;
}

function pageHtml() {
  let html = panel.webview.html;
  const nonce = (html.match(/nonce-([A-Za-z0-9+/=]+)/) || [])[1];
  // La CSP de VS Code interdit fetch/EventSource : on l'ouvre au serveur local pour le banc d'essai
  html = html.replace(/script-src 'nonce-[^']+'/, (m) => `${m}; connect-src 'self'`);
  html = html.replace(`<script nonce="${nonce}">window.IBMI_INITIAL_PREFS`,
    `<script nonce="${nonce}">${BRIDGE}</script>\n<script nonce="${nonce}">window.IBMI_INITIAL_PREFS`);
  return html.replace('</body>', `${BAR}${harnessScript(nonce)}</body>`);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', () => { try { resolve(JSON.parse(data || 'null')); } catch (_) { resolve(null); } });
  });
}

let lastLogIndex = 0;
function lastAction() {
  const items = host.log.slice(lastLogIndex).filter(l => l.openEditable || l.clipboard || l.error || l.warning);
  lastLogIndex = host.log.length;
  const l = items[items.length - 1];
  if (!l) return '';
  if (l.clipboard) return `Presse-papiers : ${l.clipboard.split('\n').length} ligne(s) — ${l.clipboard.slice(0, 60).replace(/\s+/g, ' ')}…`;
  return l.openEditable ? `Code for IBM i ouvrirait : ${l.openEditable}` : (l.error || l.warning);
}

const server = http.createServer(async (req, res) => {
  try {
    const p = await ensurePanel();
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(pageHtml());
    }
    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': ok\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return undefined;
    }
    if (req.method === 'POST' && url.pathname === '/post') {
      p.receive(await readBody(req));
      res.writeHead(204);
      return res.end();
    }
    if (req.method === 'POST' && url.pathname.startsWith('/harness/')) {
      const action = url.pathname.slice('/harness/'.length);
      let message = '';
      if (action === 'connect') { await host.connect(); message = 'Connecté à mock.local'; }
      else if (action === 'disconnect') { host.disconnect(); message = 'Déconnecté'; }
      else if (action === 'scanLibrary') {
        await host.vscode.commands.executeCommand('ibmiExplorer.scanLibrary', { library: url.searchParams.get('lib') }, undefined);
        message = 'Commande envoyée';
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ message }));
    }
    if (req.method === 'GET' && url.pathname === '/harness/log') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ message: lastAction() }));
    }
    res.writeHead(404);
    return res.end();
  } catch (err) {
    res.writeHead(500);
    return res.end(String(err && err.message));
  }
});

host.connect().then(() => {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Banc d'essai de l'extension : http://127.0.0.1:${PORT}  (faux Code for IBM i, données simulées)`);
  });
});
