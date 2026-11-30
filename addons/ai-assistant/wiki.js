'use strict';

/** Lecture du wiki public et filtre de publication. Aucune écriture. */

const BASE = 'https://raw.githubusercontent.com/dylan-bialade/wiki-ibm/main/';
const MAX_CHARS = 60000;
const READABLE = /^(?:README\.md|llms\.txt|liens\.json|(?:docs|architecture|sources)\/[\p{L}\p{N}_\-./#$@]+\.(?:md|csv|txt))$/u;
const FICHES = [
  '01-comprendre-ibm-i', '02-reference-systeme', '03-rpg-par-version', '04-db2-for-i-et-sql',
  '05-emploi-et-formation', '06-cycle-rpg-et-sous-routines', '07-sql-embarque-en-rpg', '08-impression-et-printer-ibm-i'
];

async function readPage({ chemin, debut = 0 }, fetchFn = fetch) {
  if (typeof chemin !== 'string' || !READABLE.test(chemin) || chemin.split('/').includes('..')) {
    throw new Error('Chemin refusé : seules les pages texte du wiki sont lisibles.');
  }
  const url = BASE + chemin.split('/').map(encodeURIComponent).join('/');
  const res = await fetchFn(url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
  if (!res.ok) throw new Error(`Page du wiki illisible (HTTP ${res.status}) : ${chemin}`);
  const text = await res.text();
  const start = Number.isInteger(debut) && debut > 0 ? debut : 0;
  const part = text.slice(start, start + MAX_CHARS);
  const next = start + part.length;
  return next < text.length
    ? `${part}\n\n[Page incomplète : ${next} caractères lus sur ${text.length}. Rappelle l'outil avec debut=${next}.]`
    : part;
}

const SECRETS = [
  [/sk-ant-[\w-]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY/, 'une clé ou un jeton'],
  [/(?:mot de passe|password|passwd|pwd|token|api[_ -]?key)\s*[:=]\s*\S+/i, 'un mot de passe ou un jeton possible'],
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/, 'une adresse IP'],
  [/[\w.+-]+@[\w-]+\.[\w.-]+/, 'une adresse e-mail']
];

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Raisons de ne pas publier : le dépôt du wiki est public. */
function findProblems(text, forbidden = []) {
  const problems = [];
  for (const [regex, label] of SECRETS) if (regex.test(text)) problems.push(`Contient ${label}.`);
  const tokens = new Set(String(text).toUpperCase().split(/[^A-Z0-9@#$_]+/));
  for (const word of forbidden) {
    if (typeof word !== 'string' || word.length < 3) continue;
    const found = /^[A-Za-z0-9@#$_]+$/.test(word) ? tokens.has(word.toUpperCase())
      : new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(word)}(?![A-Za-z0-9])`, 'i').test(text);
    if (found) problems.push(`Contient un nom réel de ton environnement : « ${word} » (utiliser BIBnn ou retirer).`);
  }
  return problems;
}

module.exports = { readPage, findProblems, FICHES };
