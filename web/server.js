'use strict';

const path = require('path');
const ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });

const express = require('express');
const core = require('@ibmi-explorer/core');
const validate = core;
const { appError, errorBody, i18n } = core;

// Langue des journaux et des messages du serveur ; l'interface retraduit les erreurs dans la sienne
i18n.setLanguage(process.env.IBMI_LANG || Intl.DateTimeFormat().resolvedOptions().locale);
const client = require('./ibmiClient');

const cache = core.createFileCache(path.join(ROOT, 'cache'));

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(ROOT, 'ui')));
// Dictionnaire de traductions commun (chargé par ui/index.html)
app.get('/i18n.js', (req, res) => res.sendFile(path.join(ROOT, 'core', 'i18n.js')));

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

function envLibraries() {
  try {
    return process.env.IBMI_LIBRARIES ? validate.libraryList(process.env.IBMI_LIBRARIES) : [];
  } catch (_) {
    return [];
  }
}

app.get('/api/config', (req, res) => {
  res.json({
    mock: client.MOCK,
    host: process.env.IBMI_HOST || (client.MOCK ? 'mock.local' : ''),
    user: process.env.IBMI_USER || (client.MOCK ? 'DEMO' : ''),
    libraries: envLibraries().length ? envLibraries() : (client.MOCK ? ['APPPTF', 'APPPGM', 'APPDTA'] : []),
    secure: process.env.IBMI_SECURE === 'true',
    hasEnvPassword: !!process.env.IBMI_PASSWORD
  });
});

app.post('/api/session', wrap(async (req, res) => {
  const b = req.body || {};
  const host = validate.host(b.host);
  const user = validate.profile(b.user);
  let password = typeof b.password === 'string' ? b.password : '';
  if (!password && process.env.IBMI_PASSWORD
      && host === (process.env.IBMI_HOST || '').trim()
      && user === (process.env.IBMI_USER || '').trim().toUpperCase()) {
    password = process.env.IBMI_PASSWORD;
  }
  if (!password && !client.MOCK) throw appError('BAD_REQUEST', 'err.passwordRequired');
  const secure = b.secure === true || b.secure === 'true';

  const session = await client.createSession({ host, user, password, secure });
  res.json({ sessionId: session.id, host, user, secure, mock: client.MOCK });
}));

app.post('/api/logout', (req, res) => {
  client.closeSession((req.body || {}).sessionId);
  res.json({ ok: true });
});

app.post('/api/scan', wrap(async (req, res) => {
  const b = req.body || {};
  const libraries = validate.libraryList(b.libraries);
  const session = client.getSession(b.sessionId);
  const started = Date.now();
  const data = await core.scan({
    run: (fn) => client.runExclusive(session, fn),
    host: session.host,
    libraries,
    forceRefresh: b.forceRefresh === true,
    mock: client.MOCK,
    cache
  });
  console.log(`[scan] ${session.host} ${libraries.join(',')} — ${data.cached ? 'cache' : (data.pgmref.length + ' lignes')} en ${Date.now() - started} ms`);
  res.json(data);
}));

app.post('/api/fields', wrap(async (req, res) => {
  const b = req.body || {};
  const file = validate.ibmiName(b.file, 'label.file');
  const libraries = b.libraries ? validate.libraryList(b.libraries) : [];
  const library = b.library && validate.isIbmiName(b.library) ? validate.ibmiName(b.library) : '';
  if (!library && libraries.length === 0) {
    throw appError('BAD_REQUEST', 'err.unknownFileLibrary');
  }
  const session = client.getSession(b.sessionId);
  const result = await client.runExclusive(session, (conn) =>
    core.describeFile(conn, { library, file, objAttribute: b.objAttribute, libraries })
  );
  res.json(result);
}));

// Modules d'un programme ILE et leur source (BOUND_MODULE_INFO)
app.post('/api/modules', wrap(async (req, res) => {
  const b = req.body || {};
  const session = client.getSession(b.sessionId);
  const result = await client.runExclusive(session, (conn) =>
    core.listBoundModules(conn, { library: b.library, program: b.program, objectType: b.objectType })
  );
  res.json(result);
}));

app.use('/api', (req, res) => {
  res.status(404).json(errorBody(appError('NOT_FOUND', 'err.unknownRoute', { path: req.originalUrl.slice(0, 100) }, 404)));
});

// Gestion d'erreurs : jamais de mot de passe ni de pile dans la réponse
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json(errorBody(appError('BAD_REQUEST', 'err.badJson')));
  }
  const appErr = client.toAppError(err);
  if (appErr.status >= 500) console.error(`[erreur] ${appErr.code} : ${appErr.message}`);
  res.status(appErr.status).json(errorBody(appErr));
});

// Express 5 appelle ce callback aussi en cas d'échec d'écoute : il faut tester l'erreur.
const server = app.listen(PORT, HOST, (err) => {
  if (err) {
    if (err.code === 'EADDRINUSE') {
      console.error(i18n.t('server.portInUse', { port: PORT, next: PORT + 1 }));
    } else {
      console.error(i18n.t('server.listenFailed', { address: `${HOST}:${PORT}`, detail: err.message }));
    }
    process.exit(1);
  }
  console.log(i18n.t(client.MOCK ? 'server.listeningMock' : 'server.listening', { url: `http://${HOST}:${PORT}` }));
});

function shutdown() {
  client.closeAll();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
