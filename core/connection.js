'use strict';

/**
 * Connexion IBM i commune à l'application web (JDBC / node-jt400) et à l'extension VS Code
 * (Code for IBM i). Le « driver » fourni doit exposer :
 *   query(sql, params) → Promise<lignes>   (requête paramétrée « ? »)
 *   update(sql, params) → Promise          (instruction sans résultat)
 *   close()                                (facultatif)
 * Les commandes CL passent par QSYS2.QCMDEXC dans la même connexion SQL, donc le même job
 * et le même QTEMP que les requêtes.
 */

const { AppError, appError } = require('./validate');

function firstLine(s) {
  return String(s || '').split('\n')[0].slice(0, 300);
}

/**
 * Réduit un message d'erreur Java (trace complète) à ses lignes utiles :
 * « Error running static method\njava.sql.SQLException: X\n\tat …\nCaused by: java.net.ConnectException: Y »
 * devient « X — Y ». Sans effet sur un message ordinaire.
 */
function summarizeJavaMessage(text) {
  const seen = new Set();
  const out = [];
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line || /^at\s/.test(line) || /^\.\.\. \d+ more$/.test(line)) continue;
    if (/^Error running (static |instance )?method/i.test(line)) continue;
    const clean = line.replace(/^(Caused by:\s*)?([\w$]+\.)*[\w$]+(Exception|Error):\s*/, '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out.join(' — ');
}

function errorText(err) {
  if (!err) return '';
  const parts = [summarizeJavaMessage(err.message)];
  const causeMsg = err.cause && typeof err.cause.message === 'string' ? summarizeJavaMessage(err.cause.message) : '';
  if (causeMsg && !parts[0].includes(causeMsg)) parts.push(causeMsg);
  return parts.filter(Boolean).join(' | ') || String(err.message || err);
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

/**
 * Convertit une erreur JDBC / Java / SQL en AppError lisible.
 * @param {string} [context] clé de traduction du contexte (ex. « ctx.connection »)
 */
function toAppError(err, context) {
  if (err instanceof AppError) return err;
  const text = errorText(err);  // affiché
  // Détection sur le texte brut : il garde les noms d'exceptions Java (UnknownHostException…)
  const low = `${err && err.message} ${err && err.cause && err.cause.message} ${text}`.toLowerCase();

  if (/password|mot de passe|cpf2234|cpf22e2|cpf22e3|cpf22e4|cpf22e5|user id is not known|user profile .*disabled|profil.*désactivé|not authorized to sign/i.test(text)) {
    return appError('AUTH_FAILED', 'err.auth', { detail: firstLine(text) });
  }
  if (/unknownhost|connection refused|connect timed out|no route to host|communications error|network is unreachable|connectexception|sockettimeout|host .* not found|cannot establish the connection/i.test(low)) {
    return appError('HOST_UNREACHABLE', 'err.unreachable', { detail: firstLine(text) });
  }
  if (/libjvm|could not (find|create) (java|the java virtual machine|jvm)|nodejavabridge|unsatisfiedlinkerror|java_home|noclassdeffounderror/i.test(low)) {
    return appError('JAVA_MISSING', 'err.java', { detail: firstLine(text) });
  }
  return context
    ? appError('IBMI_ERROR', 'err.ibmiContext', { context: { key: context }, detail: firstLine(text) })
    : appError('IBMI_ERROR', 'err.ibmi', { detail: firstLine(text) });
}

/** Enveloppe autour d'un driver (JDBC, Code for IBM i ou simulé). */
class IbmiConnection {
  constructor(driver) {
    this.driver = driver;
  }

  async query(sql, params = []) {
    return this.driver.query(sql, params);
  }

  /** Exécute une commande CL via QSYS2.QCMDEXC. Les noms doivent avoir été validés en amont. */
  async cmd(command) {
    const escaped = command.replace(/'/g, "''");
    await this.driver.update(`CALL QSYS2.QCMDEXC('${escaped}')`, []);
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
    try { this.driver.close && this.driver.close(); } catch (_) { /* ignorée */ }
  }
}

/**
 * File d'attente : exécute les tâches une par une, pour que deux opérations ne se
 * partagent pas les fichiers de QTEMP (REFPGM, FFD, ACCP, DBR).
 */
function createQueue() {
  let chain = Promise.resolve();
  return function enqueue(fn) {
    const task = chain.then(fn);
    chain = task.catch(() => {});
    return task;
  };
}

module.exports = {
  IbmiConnection,
  createQueue,
  firstLine,
  summarizeJavaMessage,
  errorText,
  messageId,
  toAppError
};
