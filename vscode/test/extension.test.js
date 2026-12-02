'use strict';

/**
 * Tests de l'extension avec un faux VS Code et un faux Code for IBM i (jeu de données simulé).
 * Prérequis : « npm run vscode:build » (copie de l'interface dans media/). Lancer avec « npm test ».
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { createFakeHost } = require('./fakeHost');

function waitFor(pred, ms = 5000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    (function poll() {
      const v = pred();
      if (v) return resolve(v);
      if (Date.now() - started > ms) return reject(new Error('délai dépassé'));
      setTimeout(poll, 10);
    })();
  });
}

let seq = 0;
async function request(panel, apiPath, body) {
  const id = ++seq;
  panel.receive({ type: 'request', id, path: apiPath, body });
  const res = await waitFor(() => panel.sent.find(m => m.type === 'response' && m.id === id));
  if (!res.ok) {
    const e = new Error(res.error);
    e.code = res.code;
    throw e;
  }
  return res.data;
}

async function setup({ connected = true, language } = {}) {
  const host = createFakeHost({ language });
  if (connected) await host.connect();
  const ext = host.loadExtension();
  ext.activate(host.context);
  await host.vscode.commands.executeCommand('ibmiExplorer.open');
  const panel = await waitFor(() => host.panels[0]);
  panel.receive({ type: 'ready' });
  return { host, ext, panel };
}

test('le panneau charge l\'interface commune avec une CSP à nonce', async () => {
  const { panel } = await setup();
  const html = panel.webview.html;
  assert.match(html, /Content-Security-Policy/);
  const nonce = html.match(/nonce-([A-Za-z0-9+/=]+)/)[1];
  const scripts = html.match(/<script[^>]*>/g);
  assert.ok(scripts.length >= 2);
  for (const s of scripts) assert.ok(s.includes(`nonce="${nonce}"`), 'chaque <script> porte le nonce : ' + s);
  assert.ok(!/\son[a-z]+="/.test(html.replace(/<script[\s\S]*?<\/script>/g, '')), 'aucun gestionnaire inline (bloqué par la CSP)');
});

test('config : état de la connexion Code for IBM i et bibliothèque courante proposée', async () => {
  const { panel } = await setup();
  const cfg = await request(panel, '/api/config');
  assert.strictEqual(cfg.mode, 'vscode');
  assert.strictEqual(cfg.connected, true);
  assert.strictEqual(cfg.host, 'mock.local');
  assert.strictEqual(cfg.user, 'DEMO');
  assert.deepStrictEqual(cfg.libraries, ['APPPGM']);
  assert.strictEqual(cfg.passwordless, true);
});

test('scan complet sur la connexion Code for IBM i (même job : QCMDEXC + QTEMP)', async () => {
  const { host, panel } = await setup();
  await request(panel, '/api/session', {});
  const data = await request(panel, '/api/scan', { libraries: ['appptf', 'APPPGM', 'APPDTA', 'NOPE'], forceRefresh: true });
  assert.strictEqual(data.cached, false);
  assert.strictEqual(data.mock, false);
  assert.deepStrictEqual(data.libraries, ['APPPTF', 'APPPGM', 'APPDTA', 'NOPE']);
  assert.strictEqual(data.stats.pgmrefRows, 56);
  assert.strictEqual(data.stats.bindings, 4);
  assert.strictEqual(data.stats.dbr, 3);
  assert.ok(data.warnings.some(w => w.key === 'warn.stepKnown' && /NOPE .*CPF9810/.test(w.text)), JSON.stringify(data.warnings));
  // Les commandes passent par QCMDEXC dans le job SQL, les requêtes QSYS2 sont paramétrées
  assert.ok(host.log.some(l => l.sql && /CALL QSYS2\.QCMDEXC\('DSPPGMREF PGM\(APPPTF\/\*ALL\)/.test(l.sql)));
  const objstat = host.log.find(l => l.sql && /OBJECT_STATISTICS\(\?/.test(l.sql));
  assert.deepStrictEqual(objstat.bindings, ['APPPTF']);
  // Deuxième scan : servi par le cache de l'extension
  const again = await request(panel, '/api/scan', { libraries: ['APPPTF', 'APPPGM', 'APPDTA', 'NOPE'] });
  assert.strictEqual(again.cached, true);
  assert.ok(fs.readdirSync(path.join(host.storageDir, 'cache')).length === 1);
});

test('structure d\'un PF : champs et clés', async () => {
  const { panel } = await setup();
  const res = await request(panel, '/api/fields', { library: 'APPDTA', file: 'CUSTMAS', objAttribute: 'PF', libraries: ['APPDTA'] });
  assert.deepStrictEqual(res.accessPath, { type: 'K', unique: true });
  assert.strictEqual(res.keys[0].columnName, 'CUSNO');
  assert.ok(res.fields.length > 3);
});

test('ouvrir le source : chemin Code for IBM i LIB/FICHIER/MEMBRE.TYPE', async () => {
  const { host, panel } = await setup();
  const res = await request(panel, '/api/openSource', { library: 'APPPGMSRC', file: 'QRPGLESRC', member: 'ORD100', objAttribute: 'RPGLE' });
  assert.strictEqual(res.path, 'APPPGMSRC/QRPGLESRC/ORD100.SQLRPGLE');
  assert.deepStrictEqual(host.log.find(l => l.openEditable), { openEditable: 'APPPGMSRC/QRPGLESRC/ORD100.SQLRPGLE' });
  await assert.rejects(request(panel, '/api/openSource', { library: 'A/B', file: 'X', member: 'Y' }), { code: 'BAD_REQUEST' });
});

test('programmes ILE : source par module (BOUND_MODULE_INFO), membre ou fichier IFS', async () => {
  const { host, panel } = await setup();
  const scan = await request(panel, '/api/scan', { libraries: ['APPPGM'], forceRefresh: true });
  assert.strictEqual(scan.objectsMeta.ORD100['*PGM'].sourceMember, '', 'pas de source au niveau du programme ILE');
  assert.strictEqual(scan.objectsMeta.INV200CL['*PGM'].sourceMember, 'INV200CL', 'le programme OPM garde sa source');

  const srv = await request(panel, '/api/modules', { library: 'APPPGM', program: 'DATEUTIL', objectType: '*SRVPGM' });
  assert.deepStrictEqual(srv.modules.map(m => m.module), ['DATEUTIL', 'DATECVT', 'DATEHOL']);
  const sql = host.log.find(l => l.sql && /BOUND_MODULE_INFO/.test(l.sql));
  assert.deepStrictEqual(sql.bindings, ['APPPGM', 'DATEUTIL', '*SRVPGM'], 'requête paramétrée');

  const ord = await request(panel, '/api/modules', { library: 'APPPGM', program: 'ORD100', objectType: '*PGM' });
  assert.strictEqual(ord.modules.length, 1, 'module généré par le compilateur filtré');
  const md = ord.modules[0];
  const opened = await request(panel, '/api/openSource', { library: md.sourceLibrary, file: md.sourceFile, member: md.sourceMember, objAttribute: md.attribute });
  assert.strictEqual(opened.path, 'APPPGMSRC/QRPGLESRC/ORD100.SQLRPGLE');

  const stk = await request(panel, '/api/modules', { library: 'APPPGM', program: 'STK400', objectType: '*PGM' });
  assert.strictEqual(stk.modules[0].streamFile, '/home/dev/app/qrpglesrc/stk400.rpgle');
  await request(panel, '/api/openSource', { streamFile: stk.modules[0].streamFile });
  assert.ok(host.log.some(l => l.openEditable === '/home/dev/app/qrpglesrc/stk400.rpgle'));

  await assert.rejects(request(panel, '/api/openSource', { streamFile: '/home/../etc/passwd' }), { code: 'BAD_REQUEST' });
  await assert.rejects(request(panel, '/api/modules', { library: 'APPPGM', program: 'X', objectType: '*FILE' }), { code: 'BAD_REQUEST' });
  await assert.rejects(request(panel, '/api/modules', { library: 'APP PGM', program: 'X', objectType: '*PGM' }), { code: 'BAD_REQUEST' });
});

test('copie dans le presse-papiers de VS Code (formats de fichier)', async () => {
  const { host, panel } = await setup({ connected: false });
  const text = 'dcl-ds CUSTMASR qualified template;\n  CUSNO packed(7:0);\nend-ds;';
  assert.deepStrictEqual(await request(panel, '/api/clipboard', { text }), { copied: true });
  assert.ok(host.log.some(l => l.clipboard === text), 'fonctionne même sans connexion IBM i');
});

test('sans connexion Code for IBM i : erreur NOT_CONNECTED, puis événement à la connexion', async () => {
  const { host, panel } = await setup({ connected: false });
  const cfg = await request(panel, '/api/config');
  assert.strictEqual(cfg.connected, false);
  await assert.rejects(request(panel, '/api/scan', { libraries: ['APPPGM'] }), { code: 'NOT_CONNECTED' });
  await host.connect();
  const ev = await waitFor(() => panel.sent.find(m => m.type === 'event' && m.name === 'config' && m.config.connected));
  assert.strictEqual(ev.config.host, 'mock.local');
});

test('commande du menu contextuel : bibliothèques des nœuds sélectionnés', async () => {
  const { host, ext, panel } = await setup();
  assert.deepStrictEqual(ext.librariesFromNodes({ library: 'appdta' }), ['APPDTA']);
  assert.deepStrictEqual(ext.librariesFromNodes(null, [{ library: 'APPPTF' }, { object: { type: '*LIB', name: 'APPPGM' } }, { library: 'bad/name' }]), ['APPPTF', 'APPPGM']);
  await host.vscode.commands.executeCommand('ibmiExplorer.scanLibrary', { library: 'APPDTA' }, undefined);
  const ev = await waitFor(() => panel.sent.find(m => m.type === 'event' && m.name === 'scanLibraries'));
  assert.deepStrictEqual(ev.libraries, ['APPDTA']);
});

test('préférences et export : jamais de mot de passe, fichier enregistré', async () => {
  const { host, panel } = await setup();
  await request(panel, '/api/prefs', { libraries: ['APPPGM'], password: 'secret' });
  assert.deepStrictEqual(host.context.globalState.get('ibmiExplorer.prefs'), { libraries: ['APPPGM'] });
  const r = await request(panel, '/api/saveFile', { filename: '../../evil name.json', content: '{"a":1}' });
  assert.strictEqual(r.saved, true);
  assert.strictEqual(fs.readFileSync(path.join(host.storageDir, 'evil_name.json'), 'utf8'), '{"a":1}');
});

test('langue de VS Code : interface et messages en anglais, sinon en français', async () => {
  const en = await setup({ language: 'en-US' });
  assert.match(en.panel.webview.html, /window\.IBMI_LANG = "en"/);
  assert.strictEqual((await request(en.panel, '/api/config')).language, 'en');
  const err = await request(en.panel, '/api/modules', { library: 'APP PGM', program: 'X', objectType: '*PGM' }).catch(e => e);
  assert.strictEqual(err.message, 'Invalid IBM i library name: “APP PGM”');
  const scan = await request(en.panel, '/api/scan', { libraries: ['NOPE'], forceRefresh: true });
  assert.ok(scan.warnings.some(w => w.text === 'NOPE — DSPPGMREF: library not found (CPF9810)'), JSON.stringify(scan.warnings));

  const fr = await setup({ language: 'fr' });
  assert.match(fr.panel.webview.html, /window\.IBMI_LANG = "fr"/);
  const errFr = await request(fr.panel, '/api/modules', { library: 'APP PGM', program: 'X', objectType: '*PGM' }).catch(e => e);
  assert.strictEqual(errFr.message, 'Bibliothèque IBM i invalide : « APP PGM »');

  // Langue non prise en charge : anglais
  const de = await setup({ language: 'de' });
  assert.strictEqual((await request(de.panel, '/api/config')).language, 'en');
});
