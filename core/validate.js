'use strict';

const i18n = require('./i18n');

const NAME_RE = /^[A-Z@#$][A-Z0-9@#$_]{0,9}$/;
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9.\-:]{0,252}$/;

class AppError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status || ({
      BAD_REQUEST: 400,
      AUTH_FAILED: 401,
      SESSION_EXPIRED: 401,
      HOST_UNREACHABLE: 502,
      JAVA_MISSING: 500,
      IBMI_ERROR: 500
    })[code] || 500;
  }
}

/**
 * Erreur traduisible : « message » dans la langue de l'hôte (journaux, notifications),
 * « key » / « params » pour que l'interface la retraduise dans sa langue.
 */
function appError(code, key, params, status) {
  const err = new AppError(code, i18n.t(key, params), status);
  err.key = key;
  err.params = params || {};
  return err;
}

/** Corps JSON d'une réponse d'erreur (API REST et messages de l'extension). */
function errorBody(err) {
  const body = { error: err.message, code: err.code };
  if (err.key) {
    body.key = err.key;
    body.params = err.params;
  }
  return body;
}

/** Normalise et valide un nom d'objet IBM i (bibliothèque, fichier, programme). */
function ibmiName(value, label = 'label.name') {
  const v = String(value == null ? '' : value).trim().toUpperCase();
  if (!NAME_RE.test(v)) {
    throw appError('BAD_REQUEST', 'err.invalidName', { label: { key: label }, value: String(value).slice(0, 40) });
  }
  return v;
}

function isIbmiName(value) {
  return NAME_RE.test(String(value == null ? '' : value).trim().toUpperCase());
}

/** Liste de bibliothèques (tableau ou chaîne séparée par virgules/espaces), sans doublon, ordre conservé. */
function libraryList(value) {
  const raw = Array.isArray(value) ? value : String(value || '').split(/[\s,;]+/);
  const out = [];
  for (const item of raw) {
    if (String(item).trim() === '') continue;
    const lib = ibmiName(item, 'label.library');
    if (!out.includes(lib)) out.push(lib);
  }
  if (out.length === 0) throw appError('BAD_REQUEST', 'err.needLibrary');
  if (out.length > 50) throw appError('BAD_REQUEST', 'err.maxLibraries', { max: 50 });
  return out;
}

function host(value) {
  const v = String(value || '').trim();
  if (!HOST_RE.test(v)) throw appError('BAD_REQUEST', 'err.invalidHost');
  return v;
}

function profile(value) {
  return ibmiName(value, 'label.profile');
}

module.exports = { AppError, appError, errorBody, ibmiName, isIbmiName, libraryList, host, profile };
