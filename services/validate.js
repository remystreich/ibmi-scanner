'use strict';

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

/** Normalise et valide un nom d'objet IBM i (bibliothèque, fichier, programme). */
function ibmiName(value, label = 'nom') {
  const v = String(value == null ? '' : value).trim().toUpperCase();
  if (!NAME_RE.test(v)) {
    throw new AppError('BAD_REQUEST', `${label} IBM i invalide : « ${String(value).slice(0, 40)} »`);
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
    const lib = ibmiName(item, 'Bibliothèque');
    if (!out.includes(lib)) out.push(lib);
  }
  if (out.length === 0) throw new AppError('BAD_REQUEST', 'Indiquez au moins une bibliothèque.');
  if (out.length > 50) throw new AppError('BAD_REQUEST', 'Maximum 50 bibliothèques par scan.');
  return out;
}

function host(value) {
  const v = String(value || '').trim();
  if (!HOST_RE.test(v)) throw new AppError('BAD_REQUEST', 'Hôte IBM i invalide.');
  return v;
}

function profile(value) {
  return ibmiName(value, 'Profil utilisateur');
}

module.exports = { AppError, ibmiName, isIbmiName, libraryList, host, profile };
