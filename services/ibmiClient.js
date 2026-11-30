'use strict';

/**
 * Connexions JDBC dédiées à l'IBM i (node-jt400) et sessions serveur.
 *
 * Une session = une connexion = un job QZDASOINIT = un QTEMP. Les opérations
 * d'une session sont sérialisées pour que deux requêtes simultanées ne se
 * marchent pas dessus dans QTEMP (REFPGM, FFD, ACCP, DBR).
 * Le mot de passe reste uniquement en mémoire de ce processus.
 */

const crypto = require('crypto');
const { AppError } = require('./validate');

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

function firstLine(s) {
  return String(s || '').split('\n')[0].slice(0, 300);
}

function errorText(err) {
  if (!err) return '';
  const parts = [err.message];
  if (err.cause && err.cause.message && err.cause.message !== err.message) parts.push(err.cause.message);
  return parts.filter(Boolean).join(' | ');
}

/** Extrait le premier identifiant de message IBM i (CPF1234, SQL0204…) d'une erreur. */
function messageId(err) {
  // Les erreurs QCMDEXC arrivent en SQL0443 enveloppant le vrai message (CPFxxxx) : on le privilégie.
  const text = errorText(err);
  const sys = text.match(/\b(CPF|CPD|CPI|MCH|CPA|RNX|RNQ)[0-9A-F]{4}\b/);
  if (sys) return sys[0];
  const sql = text.match(/\bSQL[0-9]{4}\b/);
  return sql ? sql[0] : '';
}

/** Convertit une erreur JDBC / Java en AppError lisible. */
function toAppError(err, context) {
  if (err instanceof AppError) return err;
  const text = errorText(err);
  const low = text.toLowerCase();
  const prefix = context ? context + ' : ' : '';

  if (/password|mot de passe|cpf2234|cpf22e2|cpf22e3|cpf22e4|cpf22e5|user id is not known|user profile .*disabled|profil.*désactivé|not authorized to sign/i.test(text)) {
    return new AppError('AUTH_FAILED', 'Connexion refusée par l\'IBM i (profil ou mot de passe incorrect, expiré ou désactivé). ' + firstLine(text));
  }
  if (/unknownhost|connection refused|connect timed out|no route to host|communications error|network is unreachable|connectexception|sockettimeout|host .* not found/i.test(low)) {
    return new AppError('HOST_UNREACHABLE', 'Impossible de joindre l\'hôte IBM i (adresse, réseau/VPN ou serveurs hôtes arrêtés). ' + firstLine(text));
  }
  if (/jvm|libjvm|jni|java\.lang\.|could not find java|nodejavabridge/i.test(low) && !/sql/i.test(low)) {
    return new AppError('JAVA_MISSING', 'Erreur du pont Java : ' + firstLine(text));
  }
  return new AppError('IBMI_ERROR', prefix + firstLine(text));
}

/** Enveloppe autour d'une connexion (réelle ou simulée). */
class IbmiConnection {
  constructor(raw) {
    this.raw = raw;
  }

  async query(sql, params = []) {
    return this.raw.query(sql, params);
  }

  /** Exécute une commande CL via QSYS2.QCMDEXC. Les noms doivent avoir été validés en amont. */
  async cmd(command) {
    const escaped = command.replace(/'/g, "''");
    await this.raw.update(`CALL QSYS2.QCMDEXC('${escaped}')`, []);
  }

  /** Comme cmd() mais ne lève pas : renvoie { ok, error, id }. */
  async tryCmd(command) {
    try {
      await this.cmd(command);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: firstLine(errorText(err)), id: messageId(err) };
    }
  }

  close() {
    try { this.raw.close && this.raw.close(); } catch (_) { /* ignorée */ }
  }
}

async function openConnection({ host, user, password, secure }) {
  if (MOCK) {
    const mock = require('./mockClient');
    return new IbmiConnection(await mock.connect({ host, user, password }));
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
    chain: Promise.resolve()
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
  const task = session.chain.then(async () => {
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
  session.chain = task.catch(() => {});
  return task;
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
  toAppError,
  messageId,
  firstLine,
  errorText
};
