'use strict';

/**
 * Connexions JDBC dédiées à l'IBM i (node-jt400) et sessions serveur de l'application web.
 *
 * Une session = une connexion = un job QZDASOINIT = un QTEMP. Les opérations
 * d'une session sont sérialisées pour que deux requêtes simultanées ne se
 * marchent pas dessus dans QTEMP (REFPGM, FFD, ACCP, DBR).
 * Le mot de passe reste uniquement en mémoire de ce processus.
 */

const crypto = require('crypto');
const core = require('@ibmi-explorer/core');

const { AppError, IbmiConnection, createQueue, toAppError, errorText, firstLine } = core;

const MOCK = process.env.IBMI_MOCK === '1' || process.env.IBMI_MOCK === 'true';
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

let jt400 = null;
function loadJt400() {
  if (jt400) return jt400;
  try {
    jt400 = require('node-jt400');
    return jt400;
  } catch (err) {
    throw new AppError('JAVA_MISSING',
      'Le pont Java (node-jt400) ne se charge pas. Vérifiez qu\'un JDK 11+ est installé, ' +
      'puis relancez « npm install » avec JAVA_HOME défini. Détail : ' + firstLine(err.message));
  }
}

async function openConnection({ host, user, password, secure }) {
  if (MOCK) {
    return new IbmiConnection(await core.mock.connect({ host, user, password }));
  }
  const { connect } = loadJt400();
  const config = {
    host,
    user,
    password,
    'translate binary': 'true',
    naming: 'sql',
    errors: 'full',
    prompt: 'false',
    secure: secure ? 'true' : 'false'
  };
  try {
    return new IbmiConnection(await connect(config));
  } catch (err) {
    throw toAppError(err, 'Connexion');
  }
}

/* ------------------------------------------------------------------ */
/* Sessions                                                            */
/* ------------------------------------------------------------------ */

const sessions = new Map();

async function createSession(creds) {
  const conn = await openConnection(creds);
  const id = crypto.randomBytes(24).toString('hex');
  sessions.set(id, {
    id,
    host: creds.host,
    user: creds.user,
    secure: !!creds.secure,
    creds,                // mot de passe en mémoire uniquement, pour reconnexion
    conn,
    lastUsed: Date.now(),
    enqueue: createQueue()
  });
  return sessions.get(id);
}

function getSession(id) {
  const s = id && sessions.get(String(id));
  if (!s) throw new AppError('SESSION_EXPIRED', 'Session IBM i expirée ou inconnue : reconnectez-vous.');
  s.lastUsed = Date.now();
  return s;
}

/**
 * Exécute fn(conn) en exclusivité sur la connexion de la session.
 * Si la connexion a été perdue, une reconnexion est tentée une fois.
 */
function runExclusive(session, fn) {
  return session.enqueue(async () => {
    session.lastUsed = Date.now();
    try {
      return await fn(session.conn);
    } catch (err) {
      const app = toAppError(err);
      if (app.code === 'HOST_UNREACHABLE' || /closed|connection does not exist|08003|08S01/i.test(errorText(err))) {
        session.conn.close();
        session.conn = await openConnection(session.creds);
        return fn(session.conn);
      }
      throw err;
    } finally {
      session.lastUsed = Date.now();
    }
  });
}

function closeSession(id) {
  const s = sessions.get(String(id || ''));
  if (!s) return false;
  s.conn.close();
  sessions.delete(s.id);
  return true;
}

function closeAll() {
  for (const id of Array.from(sessions.keys())) closeSession(id);
}

setInterval(() => {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (now - s.lastUsed > IDLE_TIMEOUT_MS) closeSession(s.id);
  }
}, 60 * 1000).unref();

module.exports = {
  MOCK,
  createSession,
  getSession,
  runExclusive,
  closeSession,
  closeAll,
  toAppError
};
